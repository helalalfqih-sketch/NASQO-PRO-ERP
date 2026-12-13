import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FinancialBidi } from "../src/components/FinancialBidi";
import { normalizeNumericString, toMinorUnits } from "../src/utils/moneyMath";

test("directional isolation preserves Arabic, English and decimal source characters", () => {
  for (const [kind, value, direction] of [
    ["document", "INV-2026/AR-٠١٢", "ltr"],
    ["identifier", "2026/INV-007", "ltr"],
    ["amount", "١٬٢٣٤٫٥٠", "ltr"],
    ["currency", "USD دولار", "auto"],
    ["text", "شركة Alpha Trading الشرق", "auto"],
  ] as const) {
    const html = renderToStaticMarkup(createElement(FinancialBidi, { kind, value }));
    assert.match(html, new RegExp(`data-financial-bidi="${kind}"`));
    assert.match(html, new RegExp(`dir="${direction}"`));
    assert.equal(html.replace(/<[^>]*>/g, ""), value);
    assert.doesNotMatch(html, /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/);
  }
});

test("unknown financial values remain Arabic text and are never silently rendered as zero", () => {
  const html = renderToStaticMarkup(createElement(FinancialBidi, { kind: "amount", value: null, fallback: "غير متوفر" }));
  assert.match(html, /غير متوفر/);
  assert.doesNotMatch(html, /<bdi/);
  assert.doesNotMatch(html, />0</);
});

test("existing authoritative Arabic numeric parsing and exact minor units are unchanged", () => {
  assert.equal(normalizeNumericString("١٬٢٣٤٫٥٠"), "1234.50");
  assert.equal(toMinorUnits("١٬٢٣٤٫٥٠"), 123450);
  assert.equal(toMinorUnits("1234.50"), 123450);
  assert.equal(normalizeNumericString("١٢٣e٤"), "");
});

test("SmartPro financial presentation uses isolation without altering its posting and parser operations", () => {
  const src = readFileSync("src/components/erp/SmartProInvoicesPanel.tsx", "utf8");
  assert.match(src, /const money=\(v:string\|number\)=>Number\(v\)\.toLocaleString\("ar-YE",\{maximumFractionDigits:4\}\)/);
  assert.match(src, /const total=lines\.reduce\(\(sum,line\)=>sum\+Number\(line\.price\)\*Number\(line\.quantity\),0\)/);
  assert.match(src, /<time data-financial-bidi="iso-date" dir="ltr" dateTime=\{inv\.date\}>/);
  assert.match(src, /<FinancialBidi kind="amount" value=\{money\(inv\.dain\)\}/);
  assert.match(src, /<FinancialBidi kind="amount" value=\{money\(inv\.madin\)\}/);
  assert.match(src, /<FinancialBidi kind="text" value=\{inv\.account_name\}/);
  assert.match(src, /request<\{id:number;total:string;lineCount:number\}>\("invoice","POST"/);
});
