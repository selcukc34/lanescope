// The variables of the "TW Mock Golden" service flow, as it is set up on a
// BAW server (see README.md in this folder) and as golden.test.ts declares
// them for tw-mock. Synthetic: names and values are made up for the probes.
//
// `default` is the default value as Process Designer stores it (a JavaScript
// expression); no `default` means "Has default" is left unchecked. Every
// variable must exist on the server: reading an undeclared tw.local name stops
// the script on BAW (see UNDECLARED_LOCAL_FATAL in probes.ts).

export type GoldenVariableKind = "input" | "output" | "private";

export interface GoldenVariable {
  name: string;
  kind: GoldenVariableKind;
  type:
    | "String"
    | "Integer"
    | "Decimal"
    | "Boolean"
    | "Date"
    | "Map"
    | "GoldenItem";
  isList?: boolean;
  default?: string;
  /** What to enter in Process Designer, exactly (texts in quotes, with their length). */
  designer?: string;
  /** How the default is entered in Process Designer: a value in the field, the form of a list or business object, or a script. */
  entered?: "value" | "form" | "script";
}

/** The business object the probes create: GoldenItem { name: String, qty: Integer, tags: List of String }. */
export const GOLDEN_ITEM = {
  name: "GoldenItem",
  fields: [
    { name: "name", type: "String", isList: false },
    { name: "qty", type: "Integer", isList: false },
    { name: "tags", type: "String", isList: true },
  ],
} as const;

export const GOLDEN_VARIABLES: GoldenVariable[] = [
  // Inputs: never passed when the service runs.
  { name: "inText", kind: "input", type: "String" },
  { name: "inList", kind: "input", type: "String", isList: true },
  { name: "inItem", kind: "input", type: "GoldenItem" },
  // The output the harness writes.
  { name: "resultJson", kind: "output", type: "String" },
  // Private variables without a default.
  { name: "pText", kind: "private", type: "String" },
  { name: "pInt", kind: "private", type: "Integer" },
  { name: "pDec", kind: "private", type: "Decimal" },
  { name: "pBool", kind: "private", type: "Boolean" },
  { name: "pDate", kind: "private", type: "Date" },
  { name: "pMap", kind: "private", type: "Map" },
  { name: "pList", kind: "private", type: "String", isList: true },
  { name: "pItem", kind: "private", type: "GoldenItem" },
  // Private variables with a default.
  {
    name: "pTextDef",
    kind: "private",
    type: "String",
    default: '"golden"',
    designer: "'golden' (6 characters)",
    entered: "value",
  },
  // Set up on BAW 23.0.2 as a single space.
  {
    name: "pTextSpaced",
    kind: "private",
    type: "String",
    default: '" "',
    designer: "' ' (1 character: a single space)",
    entered: "value",
  },
  {
    name: "pIntDef",
    kind: "private",
    type: "Integer",
    default: "42",
    designer: "42",
    entered: "value",
  },
  {
    name: "pDecDef",
    kind: "private",
    type: "Decimal",
    default: "2.5",
    designer: "2.5",
    entered: "value",
  },
  {
    name: "pBoolDef",
    kind: "private",
    type: "Boolean",
    default: "true",
    designer: "true",
    entered: "value",
  },
  {
    name: "pListDef",
    kind: "private",
    type: "String",
    isList: true,
    default:
      'var autoObject = new tw.object.listOf.toolkit.TWSYS.String();\nautoObject[0] = "a";\nautoObject[1] = "b";\nautoObject',
    designer: "two items: 'a' (1 character), 'b' (1 character)",
    entered: "form",
  },
  {
    name: "pItemDef",
    kind: "private",
    type: "GoldenItem",
    // The form writes BAW's autoObject script; tags was left empty, yet on BAW 23.0.2 it holds a list:
    // the script creates every list field (inferred from the result). The list form is the one the golden app's export
    // holds (tw.object.listOf.toolkit.TWSYS.String, Process Designer's), as for pListDef.
    default:
      'var autoObject = new tw.object.GoldenItem();\nautoObject.name = "n1";\nautoObject.qty = 3;\nautoObject.tags = new tw.object.listOf.toolkit.TWSYS.String();\nautoObject',
    designer: "name = 'n1' (2 characters), qty = 3, tags left empty",
    entered: "form",
  },
  {
    name: "pOrderFirst",
    kind: "private",
    type: "String",
    default: '"first"',
    designer: "'first' (5 characters)",
    entered: "value",
  },
  // Q8: Process Designer (BAW 23.0.2) takes no script default for a String, only a value, so the
  // default cannot read pOrderFirst; it is the empty text. In the first round it had no default.
  {
    name: "pOrderSecond",
    kind: "private",
    type: "String",
    default: '""',
    designer:
      "'' (0 characters: the empty text; Process Designer takes no script default for a String)",
    entered: "value",
  },
  // Private variables the probes write to (no default).
  { name: "pWorkText", kind: "private", type: "String" },
  { name: "pWorkInt", kind: "private", type: "Integer" },
  { name: "pWorkDec", kind: "private", type: "Decimal" },
  { name: "pWorkBool", kind: "private", type: "Boolean" },
  { name: "pWorkDate", kind: "private", type: "Date" },
  { name: "pWorkList", kind: "private", type: "String", isList: true },
  { name: "pWorkItem", kind: "private", type: "GoldenItem" },
];

/**
 * tw.local names the probes touch on purpose without declaring them (UNDECLARED_LOCAL_FATAL in
 * probes.ts): no flow declares them.
 */
export const UNDECLARED_ON_PURPOSE = [
  "notDeclaredAnywhere",
  "notDeclaredWritten",
] as const;

/** The loop variables of the "TW Mock Golden Fatal" flow (fatalHarness.ts), beyond GOLDEN_VARIABLES. */
export const FATAL_LOOP_VARIABLES: GoldenVariable[] = [
  {
    name: "pIdx",
    kind: "private",
    type: "Integer",
    default: "0",
    designer: "0",
    entered: "value",
  },
  { name: "pCount", kind: "private", type: "Integer" },
  { name: "pResults", kind: "private", type: "String", isList: true },
];

/**
 * The variables of the "TW Mock Golden Fatal" flow: every variable of the main flow, the same way
 * (its probes read them, and a probe that lists tw.local must see the same names), and the loop's.
 */
export const FATAL_FLOW_VARIABLES: GoldenVariable[] = [
  ...GOLDEN_VARIABLES,
  ...FATAL_LOOP_VARIABLES,
];

/** Optional: an exposed process value GoldenEPV (Q16). Default values as typed in Process Designer. */
export const GOLDEN_EPV = {
  name: "GoldenEPV",
  variables: [
    // Typed as '  padded  ' (two spaces each side): the EPV editor of Process Designer (BAW 23.0.2) trims it on entry.
    { name: "eText", type: "String", default: "padded" },
    { name: "eInt", type: "Integer", default: "7" },
    { name: "eDec", type: "Decimal", default: "1.25" },
    { name: "eBool", type: "Boolean", default: "TRUE" },
    { name: "eDate", type: "Date", default: "2026-01-15" },
    { name: "eNone", type: "String" },
  ],
} as const;

/** Optional: environment variables (Q17). Values per environment type as typed in Process Designer. */
export const GOLDEN_ENV = [
  {
    name: "GOLDEN_ENV",
    default: "default-value",
    development: "dev-value",
    test: "test-value",
    staging: "staging-value",
    production: "production-value",
  },
  { name: "GOLDEN_ENV_DEFAULT_ONLY", default: "default-only" },
  { name: "GOLDEN_ENV_EMPTY" },
] as const;

/** The variables as a Markdown table (README.md "Rebuilding the golden app from scratch" holds it; a test keeps the two equal). */
export function renderVariableTable(
  variables: readonly GoldenVariable[] = GOLDEN_VARIABLES,
): string {
  const rows = variables.map((v) => {
    const cells = [
      `\`${v.name}\``,
      v.type,
      v.isList ? "yes" : "no",
      v.kind,
      v.default === undefined ? "no" : "yes",
      v.default === undefined ? "" : (v.designer ?? "").replace(/\|/g, "\\|"),
      v.default === undefined ? "" : (v.entered ?? "value"),
    ];
    return `| ${cells.join(" | ")} |`;
  });
  return [
    "| Name | Type | List | Kind | Default | Default value, exactly | Entered as |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}
