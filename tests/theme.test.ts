import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  APP_ICON_IDS,
  MIN_TEXT_CONTRAST_RATIO,
  ThemeContrastError,
  YORKSTEAD_DARK_TOKENS,
  YORKSTEAD_LIGHT_TOKENS,
  YORKSTEAD_PALETTE,
  contrastRatio,
  pickReadableForeground,
  renderAppIconSvg,
  renderCustomerThemeCss,
  resolveCustomerTheme,
} from "../src/theme";

describe("Yorkstead design tokens", () => {
  test("match the authoritative Drive specification hex values", () => {
    assert.equal(YORKSTEAD_PALETTE.deepSlateCharcoal, "#11161D");
    assert.equal(YORKSTEAD_PALETTE.warmAlabasterPaper, "#F7F6F0");
    assert.equal(YORKSTEAD_PALETTE.signalElectricBlue, "#0A84FF");
    assert.equal(YORKSTEAD_PALETTE.approvalEmeraldGreen, "#16A34A");
    assert.equal(YORKSTEAD_PALETTE.stickyNoteAmber, "#FDE68A");

    assert.equal(YORKSTEAD_LIGHT_TOKENS.background, "#F7F6F0");
    assert.equal(YORKSTEAD_LIGHT_TOKENS.foreground, "#11161D");
    assert.equal(YORKSTEAD_DARK_TOKENS.background, "#11161D");
    assert.equal(YORKSTEAD_DARK_TOKENS.foreground, "#F7F6F0");
  });

  test("light and dark foreground/background pairs exceed WCAG AA 4.5:1", () => {
    assert.ok(
      contrastRatio(YORKSTEAD_LIGHT_TOKENS.foreground, YORKSTEAD_LIGHT_TOKENS.background) >=
        MIN_TEXT_CONTRAST_RATIO,
    );
    assert.ok(
      contrastRatio(YORKSTEAD_DARK_TOKENS.foreground, YORKSTEAD_DARK_TOKENS.background) >=
        MIN_TEXT_CONTRAST_RATIO,
    );
    assert.ok(
      contrastRatio(YORKSTEAD_LIGHT_TOKENS.primaryText, YORKSTEAD_LIGHT_TOKENS.background) >=
        MIN_TEXT_CONTRAST_RATIO,
    );
    assert.ok(
      contrastRatio(YORKSTEAD_DARK_TOKENS.primaryText, YORKSTEAD_DARK_TOKENS.background) >=
        MIN_TEXT_CONTRAST_RATIO,
    );
  });
});

describe("Customer theme resolver", () => {
  test("layered mode preserves house surfaces while swapping customer primary", () => {
    const resolved = resolveCustomerTheme({
      businessName: "Front Range Mechanical",
      appName: "TicketWrap",
      mode: "layered",
      brand: { primary: "#0D7389", accent: "#948246" },
      surfaceOverrides: {
        light: { background: "#000000" },
        fontSans: "Comic Sans MS",
      },
    });

    assert.equal(resolved.light.background, "#F7F6F0");
    assert.equal(resolved.light.primary, "#0D7389");
    assert.equal(resolved.fontSans, undefined);
    assert.equal(resolved.notes.some((n) => n.level === "ignored"), true);
  });

  test("full mode applies surface and font overrides", () => {
    const resolved = resolveCustomerTheme({
      businessName: "Custom Co",
      appName: "CustomOps",
      mode: "full",
      surfaceOverrides: {
        light: { background: "#FFFFFF", foreground: "#11161D" },
        fontSans: "Inter, sans-serif",
      },
    });

    assert.equal(resolved.light.background, "#FFFFFF");
    assert.equal(resolved.fontSans, "Inter, sans-serif");
  });

  test("strict mode throws ThemeContrastError on invalid hex or low contrast", () => {
    assert.throws(
      () =>
        resolveCustomerTheme(
          {
            businessName: "Bad Hex Co",
            appName: "TestApp",
            brand: { primary: "not-a-color" },
          },
          { strict: true },
        ),
      ThemeContrastError,
    );

    assert.throws(
      () =>
        resolveCustomerTheme(
          {
            businessName: "Low Contrast Co",
            appName: "TestApp",
            brand: { primary: "#FDE68A" },
          },
          { strict: true },
        ),
      ThemeContrastError,
    );
  });

  test("renderCustomerThemeCss emits only changed tokens and blocks unsafe URLs", () => {
    const house = resolveCustomerTheme();
    assert.equal(renderCustomerThemeCss(house), "");

    const branded = resolveCustomerTheme({
      businessName: "Alpine HVAC",
      appName: "TicketWrap",
      logoUrl: "javascript:alert(1)",
      brand: { primary: "#0D7389" },
    });
    assert.equal(branded.logoUrl, undefined);
    const css = renderCustomerThemeCss(branded);
    assert.ok(css.includes("--primary: #0D7389;"));
    assert.ok(css.includes(".dark {"));
  });

  test("pickReadableForeground selects high-contrast ink", () => {
    assert.equal(pickReadableForeground("#11161D"), "#FFFFFF");
    assert.equal(pickReadableForeground("#FDE68A"), "#11161D");
  });
});

describe("Unified 5-app SVG icon definitions", () => {
  test("every icon renders a transparent SVG with zero background tile, gradients, or filters", () => {
    assert.equal(APP_ICON_IDS.length, 5);
    for (const id of APP_ICON_IDS) {
      const autoSvg = renderAppIconSvg(id, { variant: "auto" });
      const lightSvg = renderAppIconSvg(id, { variant: "light" });
      const darkSvg = renderAppIconSvg(id, { variant: "dark" });
      assert.ok(autoSvg.includes('viewBox="0 0 256 256"'));
      assert.ok(!autoSvg.includes('fill="#F7F6F0"'));
      assert.ok(!autoSvg.includes('fill="#11161D"'));
      assert.ok(!autoSvg.includes("<linearGradient"));
      assert.ok(!autoSvg.includes("<radialGradient"));
      assert.ok(!autoSvg.includes("<filter"));
      assert.ok(lightSvg.includes("#111520"));
      assert.ok(darkSvg.includes("#FFFFFF"));
    }
  });
});
