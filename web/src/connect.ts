/**
 * Which edges and nodes fit together, per diagram type: for adding a connected node from the
 * canvas ("what comes next after a storage?") and for changing an edge's type.
 */

export interface Connection {
  /** The edge operator, written from the existing node to the new one. */
  op: string;
  /** Kind of the node at the other end. */
  toKind: string;
  /** Menu text. */
  label: string;
}

const ACCESS = (to: string): Connection[] => [
  { op: "->", toKind: to, label: `${to === "storage" ? "writes" : "is read by"} ${to}` },
  { op: "<-", toKind: to, label: `${to === "storage" ? "reads" : "is written by"} ${to}` },
  { op: "<->", toKind: to, label: `${to === "storage" ? "modifies" : "is modified by"} ${to}` },
];

/** Per diagram type and node kind: the connections that start there. */
export const CONNECTIONS: Record<string, Record<string, Connection[]>> = {
  "fmc-block": {
    agent: [
      ...ACCESS("storage"),
      { op: "-o-", toKind: "agent", label: "channel to agent" },
      { op: "-R>", toKind: "agent", label: "requests from agent" },
      { op: "<R-", toKind: "agent", label: "is requested by agent" },
      { op: "--", toKind: "channel", label: "joins shared channel" },
    ],
    storage: ACCESS("agent"),
    channel: [{ op: "--", toKind: "agent", label: "joined by agent" }],
  },
  "fmc-petri": {
    transition: [{ op: "->", toKind: "place", label: "puts into place" }],
    place: [{ op: "->", toKind: "transition", label: "enables transition" }],
  },
  "fmc-state": {
    state: [{ op: "->", toKind: "state", label: "goes to state" }],
  },
  "fmc-er": {
    entity: [
      { op: "--", toKind: "entity", label: "n:m with entity set" },
      { op: "->", toKind: "entity", label: "1:n with entity set" },
      { op: "<->", toKind: "entity", label: "1:1 with entity set" },
      { op: "--", toKind: "relation", label: "takes part in relation" },
    ],
    relation: [{ op: "--", toKind: "entity", label: "relates entity set" }],
  },
};

/** Node kinds that can be added on their own, per diagram type (first: the default). */
export const NODE_KINDS: Record<string, string[]> = {
  "fmc-block": ["agent", "storage", "channel"],
  "fmc-petri": ["transition", "place"],
  "fmc-state": ["state"],
  "fmc-er": ["entity", "relation"],
};

/** Connections from a node of kind `kind`. */
export function connectionsFrom(type: string, kind: string): Connection[] {
  return CONNECTIONS[type]?.[kind] ?? [];
}

/** The operators that may join an existing node of kind `a` to one of kind `b` (written `a op b`). */
export function opsBetween(type: string, a: string, b: string): Connection[] {
  return connectionsFrom(type, a).filter((c) => c.toKind === b);
}

/** A short description of an operator, for tooltips and the edge's Type menu. */
export const OP_NAMES: Record<string, string> = {
  "->": "write access (arrow to the target)",
  "<-": "read access (arrow to the source)",
  "<->": "modify access",
  "-o-": "channel",
  "-R>": "request/response channel",
  "<R-": "request/response channel, reversed",
  "--": "arc",
};
