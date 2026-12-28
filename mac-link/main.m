// Carries bytes between Puffy Prints and a paired StickerPix over classic Bluetooth.
// It knows nothing about printing: the app builds every message.
//
// Both directions use the same framing: one type byte, a 4-byte big-endian length, then the payload.
//   in:  W bytes to send    C close
//   out: O opened (name)    D bytes received    A last W fully sent    E failed (code, newline, detail)
#import <Foundation/Foundation.h>
#import <IOBluetooth/IOBluetooth.h>

// How long to wait for the printer's radio, then for its answer. A channel opens in about 0.2 s,
// and macOS never tells apps about a refusal, so silence means the printer said no.
static const NSTimeInterval kReachTimeout = 8, kChannelTimeout = 3;

static void emit(char type, NSData *payload) {
  uint32_t length = CFSwapInt32HostToBig((uint32_t)payload.length);
  NSMutableData *frame = [NSMutableData dataWithBytes:&type length:1];
  [frame appendBytes:&length length:4];
  if (payload) [frame appendData:payload];
  // This fails only when the app has gone. The end of stdin then closes the link.
  [NSFileHandle.fileHandleWithStandardOutput writeData:frame error:nil];
}

@interface Link : NSObject <IOBluetoothRFCOMMChannelDelegate>
@end

@implementation Link {
  IOBluetoothDevice *_device;
  IOBluetoothRFCOMMChannel *_channel;
  BOOL _isOpen, _closing, _finished;
  int _exitCode;
  // Pieces no larger than the channel allows. An empty one marks the end of a W message.
  NSMutableArray<NSData *> *_queue;
  // The system reads this memory until it reports the write as finished.
  NSData *_sending;
  BluetoothRFCOMMChannelID _tried;
  int _attempt;
  NSDate *_deadline;
}

- (void)open {
  _queue = [NSMutableArray array];
  for (IOBluetoothDevice *device in IOBluetoothDevice.pairedDevices) {
    if ([device.name hasPrefix:@"StickerPix"]) { _device = device; break; }
  }
  if (!_device) return [self fail:@"not-paired" detail:@"No paired StickerPix"];

  _deadline = [NSDate dateWithTimeIntervalSinceNow:kReachTimeout];
  [self tryChannel:self.advertisedChannel];
}

// The serial channel moves between sessions. This is the Mac's latest copy of what the printer advertises.
- (BluetoothRFCOMMChannelID)advertisedChannel {
  BluetoothRFCOMMChannelID listed = 0;
  IOBluetoothSDPServiceRecord *record = [_device getServiceRecordForUUID:[IOBluetoothSDPUUID uuid16:kBluetoothSDPUUID16ServiceClassSerialPort]];
  return [record getRFCOMMChannelID:&listed] == kIOReturnSuccess && listed > 0 ? listed : 1;
}

- (void)tryChannel:(BluetoothRFCOMMChannelID)channelID {
  _tried = channelID;
  int attempt = ++_attempt;
  [_channel setDelegate:nil];
  IOBluetoothRFCOMMChannel *channel = nil;
  IOReturn status = [_device openRFCOMMChannelAsync:&channel withChannelID:channelID delegate:self];
  _channel = channel;
  if (status != kIOReturnSuccess) fprintf(stderr, "channel %d: 0x%x\n", channelID, status);
  [self waitFor:attempt];
}

- (void)waitFor:(int)attempt {
  // The first request also has to reach the printer, which can take a few seconds.
  BOOL reached = attempt > 1 || _device.isConnected;
  if (!reached && _deadline.timeIntervalSinceNow < 0) return [self fail:@"unreachable" detail:@"The printer's radio did not respond"];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (reached ? kChannelTimeout : 0.2) * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
    if (self->_isOpen || self->_closing || attempt != self->_attempt) return;
    if (!reached) return [self waitFor:attempt];
    // Connecting refreshed the service list. Try again only if the channel moved: with a pairing the
    // printer no longer accepts, every try counts as a failed login and it soon locks this Mac out.
    BluetoothRFCOMMChannelID latest = self.advertisedChannel;
    if (attempt == 1 && latest != self->_tried) return [self tryChannel:latest];
    [self fail:@"no-answer" detail:[NSString stringWithFormat:@"Channel %d was refused", self->_tried]];
  });
}

- (void)send:(NSData *)bytes {
  if (!_isOpen) return;
  NSUInteger limit = MAX(1, [_channel getMTU]);
  for (NSUInteger start = 0; start < bytes.length; start += limit) {
    [_queue addObject:[bytes subdataWithRange:NSMakeRange(start, MIN(limit, bytes.length - start))]];
  }
  [_queue addObject:NSData.data];
  [self sendNext];
}

- (void)sendNext {
  while (_isOpen && !_sending && _queue.count) {
    NSData *piece = _queue.firstObject;
    [_queue removeObjectAtIndex:0];
    if (!piece.length) { emit('A', nil); continue; }
    _sending = piece;
    IOReturn status = [_channel writeAsync:(void *)piece.bytes length:(UInt16)piece.length refcon:NULL];
    if (status != kIOReturnSuccess) [self fail:@"lost" detail:[NSString stringWithFormat:@"write 0x%x", status]];
  }
}

- (void)fail:(NSString *)code detail:(NSString *)detail {
  if (_closing) return;
  emit('E', [[NSString stringWithFormat:@"%@\n%@", code, detail] dataUsingEncoding:NSUTF8StringEncoding]);
  _exitCode = 1;
  [self close];
}

// Leaves politely. The printer can refuse new connections for a while after an abrupt end.
- (void)close {
  if (_closing) return;
  _closing = YES;
  if (!_isOpen) return [self finish];
  [_channel closeChannel];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ [self finish]; });
}

- (void)finish {
  if (_finished) return;
  _finished = YES;
  [_device closeConnection];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC * 3 / 10), dispatch_get_main_queue(), ^{ exit(self->_exitCode); });
}

- (void)rfcommChannelOpenComplete:(IOBluetoothRFCOMMChannel *)channel status:(IOReturn)error {
  if (_closing || _isOpen || channel != _channel) return;
  if (error != kIOReturnSuccess) return [self fail:@"no-answer" detail:[NSString stringWithFormat:@"open finished 0x%x", error]];
  fprintf(stderr, "channel %d is open\n", [channel getChannelID]);
  _isOpen = YES;
  emit('O', [_device.name dataUsingEncoding:NSUTF8StringEncoding]);
}

- (void)rfcommChannelData:(IOBluetoothRFCOMMChannel *)channel data:(void *)data length:(size_t)length {
  emit('D', [NSData dataWithBytes:data length:length]);
}

- (void)rfcommChannelWriteComplete:(IOBluetoothRFCOMMChannel *)channel refcon:(void *)refcon status:(IOReturn)error {
  _sending = nil;
  if (error != kIOReturnSuccess) return [self fail:@"lost" detail:[NSString stringWithFormat:@"write finished 0x%x", error]];
  [self sendNext];
}

- (void)rfcommChannelClosed:(IOBluetoothRFCOMMChannel *)channel {
  if (channel != _channel || (!_isOpen && !_closing)) return;
  _isOpen = NO;
  if (_closing) [self finish];
  else [self fail:@"lost" detail:@"The printer closed the connection"];
}
@end

static NSData *readExactly(NSUInteger count) {
  NSMutableData *data = [NSMutableData dataWithLength:count];
  NSUInteger have = 0;
  while (have < count) {
    ssize_t got = read(STDIN_FILENO, (char *)data.mutableBytes + have, count - have);
    if (got <= 0) return nil;
    have += got;
  }
  return data;
}

int main(void) {
  signal(SIGPIPE, SIG_IGN);
  Link *link = [Link new];
  [NSThread detachNewThreadWithBlock:^{
    for (;;) @autoreleasepool {
      NSData *head = readExactly(5);
      if (!head) break;
      const uint8_t *bytes = head.bytes;
      NSData *payload = readExactly((NSUInteger)bytes[1] << 24 | bytes[2] << 16 | bytes[3] << 8 | bytes[4]);
      if (!payload) break;
      char type = bytes[0];
      dispatch_async(dispatch_get_main_queue(), ^{
        if (type == 'W') [link send:payload];
        if (type == 'C') [link close];
      });
    }
    // The app stopped, so do not leave the printer held.
    dispatch_async(dispatch_get_main_queue(), ^{ [link close]; });
  }];
  dispatch_async(dispatch_get_main_queue(), ^{ [link open]; });
  [NSRunLoop.mainRunLoop run];
}
