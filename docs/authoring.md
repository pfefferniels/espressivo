# Authoring an MPM

> Back to the [README](../README.md).

An editor that builds or changes a performance works on the MPM record
([`reading.md`](reading.md) describes it): the document as an immutable plain value. The
functions this guide covers add, replace and remove its performances, parts, instructions and
style definitions, and replace its metadata. Each is pure: it takes a record and returns a
`Result`, either a new record or an `AuthoringFault` that says why it refused the change.
`writeMpm` writes the result, through the layout `readMpm` returned where the record was read, or
as a new document where it was built.

| Function             | What it does                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------- |
| `emptyMpm`           | A new document: one performance whose `<global>` holds an empty `<header>` and `<dated>`             |
| `addPerformance`     | A further performance, last in the document                                                          |
| `addPart`            | A part with its `@number`, `@name`, `@midi.channel` and `@midi.port`, last in its performance        |
| `updatePart`         | A part's attributes set, its header and its maps as they were                                        |
| `insertInstruction`  | An instruction, a style switch or a distribution in a map, in date order                             |
| `replaceInstruction` | An instruction replaced whole, by its `xml:id` or its ref                                            |
| `removeInstruction`  | An instruction removed, by its `xml:id` or its ref                                                   |
| `findInstruction`    | An instruction, the place of its environment and the name of its map, by its `xml:id` or ref         |
| `withoutMaps`        | Every map of the names given removed, in every environment                                           |
| `insertDef`          | A definition, with its children, in a styleDef                                                       |
| `replaceDef`         | A definition replaced whole, by its name                                                             |
| `removeDef`          | A definition removed, by its name                                                                    |
| `setMetadata`        | The `<metadata>` replaced whole, its children in the order given; null removes it                    |
| `mpmNode`            | A new instruction, definition or child of one: the fields and children given, the rest null or empty |

## A worked example

```ts
import {
  emptyMpm,
  insertDef,
  insertInstruction,
  mpmNode,
  readMpm,
  removeInstruction,
  replaceInstruction,
  writeMpm,
  type AuthoringFault,
  type MpmRecord,
  type Place,
  type Result,
  type TempoRecord,
} from 'espressivo';

/** The value of a change that must succeed. */
function must(result: Result<MpmRecord, AuthoringFault>): MpmRecord {
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
  return result.value;
}

function tempo(id: string, date: number, bpm: number | string): TempoRecord {
  return mpmNode('tempo', { date, bpm, beatLength: 0.25, id });
}

const global: Place = { performance: 0, environment: 'global' };
const soprano: Place = {
  performance: 0,
  // The part is found by its number, and created with these values where there is none.
  environment: { part: 1, create: { name: 'Soprano', midiChannel: 0, midiPort: 0 } },
};

let record = must(emptyMpm('rehearsal', 720));
record = must(
  insertDef(
    record,
    global,
    'tempoStyles',
    'basic',
    mpmNode('tempoDef', { name: 'Allegro', value: 132 }),
  ),
);
record = must(insertInstruction(record, global, 'tempoMap', tempo('t1', 0, 'Allegro')));
record = must(insertInstruction(record, global, 'tempoMap', tempo('t2', 2880, 96)));
record = must(insertInstruction(record, soprano, 'tempoMap', tempo('t3', 0, 60)));
record = must(replaceInstruction(record, 't2', tempo('t2', 1440, 100)));
record = must(removeInstruction(record, 't3'));

const text = writeMpm(record); // a new document: no layout
const back = readMpm(text); // reads back as `record`, every ref aside
```

A record read from a document is changed the same way and written through its layout, so that
everything the record does not model is written as it was read:

```ts
const read = readMpm(mpmText);
if (!read.ok) throw new Error(read.error.message);
const { record, layout } = read.value;
const changed = must(replaceInstruction(record, 'tempo-42', tempo('tempo-42', 0, 72)));
const written = writeMpm(changed, layout);
```

## What the functions promise

**Nothing the change does not reach is copied.** A record a function returns shares every node
the change does not reach with the record it was given, by reference. The node added, replaced or
removed and every node on its path from the root are new objects; nothing else is. An editor
finds what changed with `===`, and a view memoized on a map is invalidated only when that map
changed.

**A new node is written as meico writes a new element.** A node a function adds carries
`ref: null` at every depth, whatever the node it was given carried, so a copy of a read node is
written as a new element. Written through a layout, a new node goes right before its successor in
the record, or last in its container where it has none, as meico appends a part, a map or a style
collection.

**A node holds what it reads back as.** An added node holds each value as its element is written
and read back: a new `<dynamics>`' `@curvature` clamped into `[0, 1]` as meico's writer clamps
it, a new `<movement>`'s absent `@controller` as the `sustain` meico writes, an author's name with
its line ends as XML reads them. So `readMpm` of the text `writeMpm` writes reads every node back
as the record holds it. A value no document could hold is refused: a number that is not finite, a
name in `@bpm` that reads as a number, a value whose text reads back as malformed.

**Instructions are found by `xml:id` or by ref** (`InstructionKey`). `insertInstruction` requires
an `xml:id` that no node of the record carries, so every node added can be found. A node read has
a ref, the one `readMpm` gave it, so a node read without an `xml:id`, such as most `<style>`
switches in files, is found by that ref; a replacement keeps it, and needs no `xml:id` of its own
where the node it replaces has a ref. `findInstruction`, `replaceInstruction` and
`removeInstruction` refuse an id no instruction carries (`idNotFound`), one more than one carries
(`idAmbiguous`), and a ref no instruction carries (`refNotFound`).

## Where a node goes

A part, a map, a style collection, a styleDef and a definition each go last in their container.
A `Place` names a part by its `@number`, the first part of the number, as meico's
`Performance.getPart` finds one; an insertion creates the part, last in its performance, where
the place gives `create` values and no part has the number. An instruction goes into the last map
of its name in the environment, a map nested in another included: the map the renderer reads.

Among the map's entries:

- an instruction goes after every entry dated at or before it;
- a `<style>` switch goes before every entry dated at or after it, and last where none is;
- an entry `replaceInstruction` gives another date moves as meico's re-sort moves it: first among
  the entries at its new date where its date grew, last where it shrank. With the same date it
  stays where it is.

The first two are meico's `GenericMap.addElement` and `GenericMap.addStyleSwitch`, but for one
case: meico puts a switch dated after every entry first in its map ([PARITY.md](../PARITY.md)
§16).

A new `<metadata>` goes right before the first performance, as the schema's content model
`metadata? performance+` puts it, and last in the root where there is none; one read stays where
it is.

## What a replacement keeps

`replaceInstruction` and `replaceDef` replace the whole node: every attribute of the replacement,
a null field as no attribute, and its date. The replacement keeps the ref of the node it
replaces, so `writeMpm` writes it through the element read: the attributes and child elements the
record does not model are written as they were read, and only those the record models change. A
child of the replacement that carries the ref of a child of the node replaced, of its kind and
element name, is written through that child's element; every other child is new.

## The metadata

`MpmRecord.metadata` is the document's `<metadata>`, or null. Its `children` are its authors,
comments and lists of related resources, in document order, and `setMetadata` replaces them all
at once:

```ts
import { setMetadata } from 'espressivo';

record = must(
  setMetadata(record, {
    kind: 'metadata',
    ref: null,
    children: [
      { kind: 'author', ref: null, name: 'Anna Muster', number: 0, id: null },
      { kind: 'comment', ref: null, text: 'Rekonstruktion', id: null },
      {
        kind: 'relatedResources',
        ref: null,
        resources: [{ kind: 'resource', ref: null, uri: 'score.mei', type: 'mei', id: null }],
      },
    ],
  }),
);
// <metadata><author number="0">Anna Muster</author><comment>Rekonstruktion</comment>
// <relatedResources><resource uri="score.mei" type="mei" /></relatedResources></metadata>
```

An author's name and a comment's text are the text of their element before its first child
element, written escaped (`&amp;`, `&lt;`, `&gt;`) and read unescaped. A null `number` or `id` is
no attribute. A new resource is written as meico writes one: with both `@uri` and `@type`, the
empty one for null, and its `@type` without whitespace.

Where the record has a `<metadata>`, the new one keeps its ref, and so does each child of the new
one that carries the ref of a child of the old one of its kind, as a replacement keeps them: an
element or attribute of the `<metadata>` the record does not model is written as it was read. An
`xml:id` of the metadata must be one no node outside it carries.

## The faults

`AuthoringFault` is a union discriminated by `kind`:

| `kind`               | Refused because                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------ |
| `noPerformance`      | the document has no performance at the position                                                  |
| `noPart`             | the performance has no part of the number, and the place gives none to create                    |
| `partNumberTaken`    | another part of the performance has the number                                                   |
| `idNotFound`         | no instruction carries the id                                                                    |
| `idAmbiguous`        | more than one instruction carries the id                                                         |
| `refNotFound`        | no instruction carries the ref                                                                   |
| `idTaken`            | a node of the record, or another node of the one added, carries the id                           |
| `missingAttribute`   | an instruction's `date` or `xml:id`, a switch's `name.ref`, a definition's or performance's name |
| `nonFiniteNumber`    | a number is NaN or infinite                                                                      |
| `notAnInteger`       | a part's number, channel or port, an author's number or a performance's resolution is fractional |
| `notPositive`        | a performance's resolution is not above 0                                                        |
| `nameReadsAsNumber`  | a name in `@bpm`, `@volume` or `@transition.to` reads as a number                                |
| `unreadableValue`    | a value is written as a text that reads back as malformed                                        |
| `unwrittenAttribute` | a new distribution holds a field of another family, which its element is not written with        |
| `misnamed`           | a map name, a style collection name or an element name reads back as something else              |
| `otherKind`          | a replacement is an element of another name than the node it replaces                            |
| `noDef`              | the environment has no definition of the name in that styleDef of that collection                |
| `defNameTaken`       | the styleDef holds a definition of the name                                                      |
