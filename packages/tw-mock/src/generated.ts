// The default value script BAW (Process Designer) writes for a business
// object or a list variable when the default is set with the form:
//
//   var autoObject = new tw.object.Order();
//   autoObject.name = "a";
//   autoObject.customer = new tw.object.Customer();
//   autoObject.customer.name = "";
//   autoObject.lines = new tw.object.listOf.Line();
//   autoObject.lines[0] = new tw.object.Line();
//   autoObject.lines[0].qty = 1;
//   autoObject
//
// It is generated, not written by a person: the ES5 check and lint leave it
// out (it is still run as the variable's default).

const NAME = '[A-Za-z_$][\\w$]*';
const HEADER = new RegExp(`^var autoObject = new tw\\.object\\.(?:listOf\\.)?${NAME}\\(\\);?$`);
const VALUE = `(?:"(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'|-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?|true|false|null|new tw\\.object\\.(?:listOf\\.)?${NAME}\\(\\)|new TWDate\\(\\))`;
const ASSIGNMENT = new RegExp(`^autoObject(?:\\.${NAME}|\\[\\d+\\])+ = ${VALUE};?$`);

/** True for BAW's generated autoObject default (header, assignments of literals and new objects, then autoObject). */
export function isGeneratedDefault(text: string): boolean {
  const lines = text
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (lines.length < 2 || !HEADER.test(lines[0]!) || !/^autoObject;?$/.test(lines[lines.length - 1]!)) return false;
  return lines.slice(1, -1).every((l) => ASSIGNMENT.test(l));
}
