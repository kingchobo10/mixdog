// Delivery step — MuseBot real-AI (v1 §1, v2 §8 F-5).
//
// "Deliver" writes the collected result to its destination file and
// verifies the bytes on disk. It is a real pipeline step, not a log
// line: T2's PASS requires the delivered file to byte-match the model
// output. A delivery failure (F-5) is a pipeline failure, escalated
// to Needs You (P5) — never silently treated as delivered.
import { promises as fs } from "node:fs";

export async function deliverOutput(outputText, deliveryPath) {
  if (typeof outputText !== "string") {
    throw new Error("deliverOutput: outputText must be a string");
  }
  await fs.writeFile(deliveryPath, outputText, "utf8");
  const onDisk = await fs.readFile(deliveryPath, "utf8");
  if (onDisk !== outputText) {
    throw new Error("deliverOutput: verification mismatch after write");
  }
  return { deliveryPath, chars: outputText.length, verified: true };
}
