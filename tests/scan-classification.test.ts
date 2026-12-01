import assert from "node:assert/strict";
import test from "node:test";
import { ScanService } from "../src/core/scan-service.js";

function service(): ScanService {
  return new ScanService({} as never);
}

test("image placeholders alone are not meaningful text", () => {
  const scan = service() as unknown as {
    hasMeaningfulText(text: string): boolean;
  };
  assert.equal(scan.hasMeaningfulText("[图片 279x168]"), false);
  assert.equal(scan.hasMeaningfulText("[图片 279x168]这是什么？"), true);
  assert.equal(scan.hasMeaningfulText("[图片]"), false);
  assert.equal(
    scan.hasMeaningfulText("[图片]\n\n[图片 OCR，仅作文字参考]\n安全分析"),
    false,
  );
});
