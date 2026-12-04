// The text of every file inside the opened file, read from disk, for the Raw
// XML search: a .twx or a Bob .zip through lanescope-core's readRawArchive
// (which names the files after the objects they hold), a single .bpmn as the
// file itself. The file size is checked before it is read. Read-only; never
// writes anything.

import { readFile, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { readRawArchive, RawTextError, TWX_RAW_LIMITS, type RawTextHints } from 'lanescope-core/raw-text';
import { RawCorpus, type RawEntry } from 'lanescope-core/raw-search';
import { DEFAULT_TEXT_ENTRY_LIMITS, type TextEntryLimits } from 'twx-kit/text-entries';
import { DEFAULT_TWX_LIMITS } from 'twx-kit';
import { decodeText } from 'twx-kit/zip';
import { DEFAULT_LIMITS as BOB_LIMITS } from './bpmnInput';

/** Limits of a Bob .zip: those of the Bob reader (src/input/bpmnInput). */
export const BOB_RAW_LIMITS: TextEntryLimits = {
  ...DEFAULT_TEXT_ENTRY_LIMITS,
  maxEntries: BOB_LIMITS.maxEntries,
  maxEntryBytes: BOB_LIMITS.maxUncompressedBytes,
  maxTotalUncompressedBytes: BOB_LIMITS.maxUncompressedBytes,
};

/** Reads the text files of a .twx, .zip or .bpmn from disk. */
export async function readRawCorpus(filePath: string, hints: RawTextHints = {}): Promise<RawCorpus> {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.bpmn') {
    if ((await stat(filePath)).size > BOB_LIMITS.maxUncompressedBytes) {
      throw new RawTextError(`The file is larger than ${BOB_LIMITS.maxUncompressedBytes} bytes.`);
    }
    const bytes = await readFile(filePath);
    const entry: RawEntry = { path: path.basename(filePath), kind: 'BPMN', text: decodeText(bytes) };
    return new RawCorpus([entry], undefined, { nestedZips: 0, skipped: 0, totalBytes: bytes.length });
  }
  const limits = ext === '.twx' ? TWX_RAW_LIMITS : BOB_RAW_LIMITS;
  const maxFile = ext === '.twx' ? DEFAULT_TWX_LIMITS.maxFileBytes : BOB_LIMITS.maxUncompressedBytes;
  if ((await stat(filePath)).size > maxFile) throw new RawTextError(`The file is larger than ${maxFile} bytes.`);
  return readRawArchive(await readFile(filePath), limits, hints);
}
