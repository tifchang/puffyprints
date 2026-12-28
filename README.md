# Puffy Prints

Design sticker and photo sheets on the Mac, then print and cut them on a Cricut StickerPix Print + Cut over Bluetooth, without Design Space. Everything runs in Chrome on this computer; pictures are never uploaded.

```bash
npm install     # first time only
npm run dev     # then open http://localhost:5178 in Chrome
npm test
```

## Connecting the machine

1. Turn the StickerPix on. Quit Design Space on every computer, phone and tablet: the machine accepts one connection at a time.
2. Pair it once in System Settings > Bluetooth. It keeps saying "Not Connected" there, even after you click Connect. That is normal: the Mac only holds the link open while an app is using it.
3. In Puffy Prints, click the printer icon, then **Connect StickerPix**. This only reads its status and can take a few seconds. The first time, macOS may ask to allow Bluetooth.
4. Print the alignment sheet once and enter the readings.

**Practice printer** runs the whole flow with no machine.

If the app says the saved pairing is not accepted, forget the StickerPix in System Settings > Bluetooth turn the printer off for 10 seconds and on again, then pair it. The Mac and the printer each keep a key, and the printer can lose its copy; macOS logs this as error 705 (authentication failure). If it connects but does not answer, turn it off and on.

## Adding pictures

Drop them on the sheet, choose **Add pictures**, or copy a picture anywhere and paste it with Cmd+V. **Remove background** is at the top of the panel on the right when a picture is selected.

## Background picture

**Add background** prints a picture behind the whole sheet. It is never cut and does not change any cut line. With nothing selected, the panel on the right moves, zooms or removes it. To use a pasted picture, select it and choose **Use as background**.

## How it reaches the printer

Chrome on a Mac lists a paired StickerPix but never finishes opening it. So `npm run dev` also runs a small Bluetooth helper (`mac-link/main.m`), compiled on first use with Apple's command line tools. Only the Puffy Prints page can use it. On other systems the app uses Chrome's own serial connection, which has not been tested with this printer.

## How cut lines are made

- **Follow artwork** traces the see-through edge of the picture, fills holes, ignores specks, adds the border and smooths narrow notches. Rectangle, oval and print-only are also available.
- Each sticker is traced on its own, so neighbors that touch are reported instead of merged.
- Color is printed 0.7 mm past the cut, so a small misalignment does not show paper.
- The alignment correction shifts the print, never the blade.

## Limits

- **Unofficial.** Cricut publishes no interface for this machine. A firmware update could break the connection, and the effect on the warranty is unknown.
- **4 x 6 photo paper** has to go through Design Space (Export photo page). Its job settings are not known.
- **White strips at the top and bottom.** Cricut lists the "4 x 7" sticker sheet as 100 x 195 mm (3.94 x 7.68 in), longer than the 7 in image the machine takes. Backgrounds do not reach the two short ends: about 15 mm stays white at the top and 5 mm at the bottom, measured from a photo of one print. The print preview shows this.
- **Kiss cuts only.** Stickers peel off the backing sheet; the backing is not cut.
- If a job's status is lost, the app never resends it. Check the machine first.

## Code map

| Folder | Contents |
| --- | --- |
| `src/cut` | Tracing, borders, spacing, bleed, background removal |
| `src/editor` | Canvas, panels, documents, arranging, checks |
| `src/render` | Sticker, sheet and test-sheet drawing, exports |
| `mac-link` | Mac Bluetooth helper and the local link to it |
| `src/printer` | Bluetooth protocol, jobs, cutter files, simulator |

## Credits

The protocol, sheet measurements and `tests/fixtures` come from [crycut](https://github.com/vavkamil/crycut) (public domain). Not affiliated with Cricut.
