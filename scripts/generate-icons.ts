import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import {
  APP_ICON_IDS,
  getAppIconInnerMarkup,
  renderAppIconSvg,
} from "../src/theme/icon-definitions";

const ROOT = process.cwd();
const OUT_DIR = join(ROOT, "public/brand/icons");
const APP_DIR = join(ROOT, "src/app");

function wrapPngAsIco(png: Buffer, size: number): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);

  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0);
  entry.writeUInt8(size >= 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(header.length + entry.length, 12);

  return Buffer.concat([header, entry, png]);
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });

  for (const id of APP_ICON_IDS) {
    // Adaptive transparent SVG (light #111520 / dark #FFFFFF via prefers-color-scheme)
    writeFileSync(join(OUT_DIR, `${id}.svg`), renderAppIconSvg(id, { variant: "auto" }), "utf8");
    // Explicit dark-surface transparent SVG
    writeFileSync(join(OUT_DIR, `${id}-dark.svg`), renderAppIconSvg(id, { variant: "dark" }), "utf8");

    // Transparent 1024x1024 light-surface PNG (#111520 + #1A85FF)
    const png1024 = await sharp(
      Buffer.from(renderAppIconSvg(id, { variant: "light", size: 1024 })),
    )
      .resize(1024, 1024)
      .png({ compressionLevel: 9 })
      .toBuffer();
    writeFileSync(join(OUT_DIR, `${id}-1024.png`), png1024);

    // Transparent 1024x1024 dark-surface PNG (#FFFFFF + #1A85FF)
    const darkPng1024 = await sharp(
      Buffer.from(renderAppIconSvg(id, { variant: "dark", size: 1024 })),
    )
      .resize(1024, 1024)
      .png({ compressionLevel: 9 })
      .toBuffer();
    writeFileSync(join(OUT_DIR, `${id}-dark-1024.png`), darkPng1024);
  }

  // Dual-mode 5-up contact sheet: Row 1 on Warm Alabaster Paper (#F7F6F0), Row 2 on Deep Slate Charcoal (#11161D)
  const tileSize = 180;
  const gap = 44;
  const padX = 56;
  const padY = 44;
  const rowGap = 36;
  const sheetWidth =
    padX * 2 +
    tileSize * APP_ICON_IDS.length +
    gap * (APP_ICON_IDS.length - 1);
  const rowHeight = padY * 2 + tileSize;
  const sheetHeight = rowHeight * 2 + rowGap;

  const renderRow = (yOffset: number, variant: "light" | "dark") =>
    APP_ICON_IDS.map((id, index) => {
      const x = padX + index * (tileSize + gap);
      const scale = tileSize / 256;
      const inner = getAppIconInnerMarkup(id, { variant, maskPrefix: `${id}-${variant}` });
      return `<g transform="translate(${x}, ${yOffset}) scale(${scale})">${inner}</g>`;
    }).join("\n");

  const sheetSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sheetWidth} ${sheetHeight}" width="${sheetWidth}" height="${sheetHeight}">
  <rect x="0" y="0" width="${sheetWidth}" height="${rowHeight}" fill="#F7F6F0" />
  <rect x="0" y="${rowHeight + rowGap}" width="${sheetWidth}" height="${rowHeight}" fill="#11161D" />
  ${renderRow(padY, "light")}
  ${renderRow(rowHeight + rowGap + padY, "dark")}
</svg>`;
  const sheetPng = await sharp(Buffer.from(sheetSvg)).png().toBuffer();
  writeFileSync(join(OUT_DIR, "preview-sheet.png"), sheetPng);

  // Starter app icon files (Yorkstead Y-Mark)
  const adaptiveFlagshipSvg = renderAppIconSvg("yorkstead-systems", { variant: "auto" });
  writeFileSync(join(APP_DIR, "icon.svg"), adaptiveFlagshipSvg, "utf8");

  const transparentFlagshipSvg = renderAppIconSvg("yorkstead-systems", {
    variant: "light",
    size: 512,
  });
  const icon512 = await sharp(Buffer.from(transparentFlagshipSvg))
    .resize(512, 512)
    .png()
    .toBuffer();
  writeFileSync(join(APP_DIR, "icon.png"), icon512);

  // Apple touch icon requires an opaque background (Warm Alabaster Paper + safe-zone padding)
  const appleSvg = renderAppIconSvg("yorkstead-systems", {
    variant: "light",
    size: 180,
    maskable: true,
  });
  const apple180 = await sharp(Buffer.from(appleSvg))
    .resize(180, 180)
    .png()
    .toBuffer();
  writeFileSync(join(APP_DIR, "apple-icon.png"), apple180);

  const icoPng = await sharp(Buffer.from(transparentFlagshipSvg))
    .resize(32, 32)
    .png()
    .toBuffer();
  writeFileSync(join(APP_DIR, "favicon.ico"), wrapPngAsIco(icoPng, 32));

  console.log("Generated Drive 5-app icons and preview sheet.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
