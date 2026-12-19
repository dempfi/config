# Keel

Keel is how code is written here: names, functions, types, errors, and how a hard subject is carried through the layers of a program. It applies in every language; the examples are Swift, with the TypeScript and Rust forms at the end. A project's own rules and gates outrank this file, and a file with an established style keeps it.

This file is the rules. `keel-full.md` beside it holds the reasoning, worked examples, case studies and decision procedures; read it before designing a module, before reviewing one, and whenever a rule here seems to fight the case in hand.

## The pipeline

A program is a pipeline. The work is split into layers, each with one job: take the data in one form and return it in the next. Data moves one way, and a layer reads only what the layer before it returned.

> Every layer removes one kind of uncertainty, and the type it returns records that the uncertainty is gone. No later layer re-checks what an earlier one settled, and no earlier layer knows the later ones exist.

| Layer    | Takes         | Returns                   | Settles                                       |
| -------- | ------------- | ------------------------- | --------------------------------------------- |
| scanner  | text          | tokens                    | where each word starts and ends               |
| parser   | tokens        | a tree of names           | structure and precedence                      |
| resolver | tree of names | a tree of ids             | which thing each name means                   |
| lowering | tree of ids   | a smaller tree            | special forms, rewritten into general ones    |
| compiler | tree          | instructions with offsets | evaluation order and where each value is kept |
| machine  | instructions  | numbers                   | the values                                    |

The resolver's tree has no names left in it, so the compiler cannot meet an unknown one. Each guarantee is carried by a type, never by a comment or a convention. A request handler, a file importer and a render path are built the same way.

- **A boundary sits where the form of the data changes**, and what crosses it is a plain value, never a callback or a handle into the previous layer.
- **One layer per uncertainty.** A layer that removes none is indirection; one that removes two is two layers.
- **A bug has an address**: the first layer whose output is wrong. **A change has a place**: the one layer that first has the information it needs.

## Short, then shorter

The first version that works is the long one. The work is the pass after it: taking out every type, file, name and layer the problem never asked for, until the design can be explained in two paragraphs and looks obvious.

- **Simple means composable.** A part is simple when it stands alone and combines with the others in more than one order. Five functions that only work as one fixed chain are one long function cut into pieces.
- **A part earns its place by having a meaning of its own**, stated in a sentence in the words of the problem. A function that only passes values along, a type that serves another type, a wrapper around a wrapper, a second mode: each comes out.
- **Over-engineering arrives as care**: a case handled before it exists, a guard against misuse nobody attempted, an abstraction with one user. Nothing is built until a second real meaning needs it.
- **Good work deletes as much as it adds.** A change that only grows the code means the simpler design has not been found yet.

## A library starts from its call site

- **Write the calling code first**, as pseudocode, several ways, and keep the one that reads most plainly. Everything behind it exists to make those lines work.
- **It reads as plain English**: `at`, `change`, `apply`. A thing that can only be named with a rare word (`witness`, `minted`) usually should not exist.
- **Weight goes behind the call site, and only to keep it light.** A macro, proxy or generator is right when the calling code gets simpler for it, and over-engineering otherwise.
- **What the caller would do by hand in a line or two, the caller does.** The mechanism that would have enforced it is not built.

## Names

- **The more a design rests on a type, the plainer its name.** Base types are single nouns of the problem (`Fault`, `Name`, `Point`, `Token`, `Expression`). A second word is spent only on a type that specializes one (`LineSegment`, `ResolutionContext`).
- **A type that does one job is its agent noun**: `Scanner`, `Parser`, `Mover`. Never `Manager`, `Helper`, `Service`, `Util`, `Handler`, `Info`, `Data`, `Impl`.
- **A type is named under the one it belongs to**, and the word after the dot is the shortest true one: `Token.Kind`, never `TokenKind`. The name is nested and the declaration is flat: `extension Compiler { enum Opcode }`, in its own file once it has any size.
- **One concept keeps one name in every layer**; the module says which (`syntax.Expression`, `resolved.Expression`). Never `ParsedExpression`, `RawCell`, `CellDTO`.
- **A function is one verb, and its arguments finish the sentence**: `distance(to:)`, `rotate(around:by:)`. A family shares the verb (`compile(cell:)`, `compile(range:)`); never a second verb for the same act (`build`, `make`, `process` beside `compile`).
- **Labels are prepositions** (`for`, `from`, `to`, `by`, `of`, `at`, `with`). `given` introduces the context a function reads. The first argument has no label when its type says what it is: `Model(source)`.
- **The mutating operation is the bare verb; the one returning a new value is its participle**: `move(by:)` and `moved(by:)`, `reversed`, `normalized`.
- **A property is a noun; a boolean is a bare adjective** (`critical`, `finished`, `locked`). `is` only where the bare word would read as a noun: `isEmpty`. A derived fact is a property (`center`), never `getCenter()`.
- **A name is as long as its scope.** Single letters for math that ends in a few lines, short role words for locals (`left`, `start`, `kind`), spelled out when the value lives long. A name never repeats its type (`nameString`, `itemsArray`).
- **Pairs use a fixed vocabulary**: `origin`/`target`, `source`, `other`, `lhs`/`rhs`, `a`/`b`, `start`/`end`, `min`/`max`, `upstream`/`downstream`. A collection is a plural, never `variableList`.
- **A named value lives on its type** (`.zero`, `.unknown`, `Angle.tau`), never a free constant.
- **An abbreviation is a name only when the field uses it** (`dt`, `pc`, `id`). Never `cfg`, `mgr`, `tmp`, `res`, `val`.

## Functions

**A function is an arrow from one type to another, and it is simpler the more ways it composes with the rest of the program.** Chain, never fan:

- **It takes the nearest type that holds what it needs**, never the root that type can be reached from. A formatter takes the `Name`, not the document.
- **A long hop is a composition of short ones.** Before writing `A → E`, look for the arrows that already compose into it.
- **It returns a type other functions take.** Returning nothing, a flag, or loose parts only one caller understands ends every chain it joins.

**The whole body is one expression**: a chain of transforms, a `switch` that is the value, a conditional that is the value.

```swift
func contains(_ point: Point) -> Bool { point.distance(to: center) <= radius }

var variables: Set<UID> {
  switch self {
  case let .variable(id, _): [id]
  case let .binary(_, l, r, _): l.variables.union(r.variables)
  case .literal: []
  }
}
```

- `map`, `flatMap`, `filter`, `reduce` and `zip` replace a loop with an accumulator. A function is passed by name where its type fits (`.map(Cell.init)`, `stack.binary(+)`), a field by key path.
- A value chosen by a condition is assigned once, never declared empty and filled in branches.
- A long function is a flat dispatcher: one exhaustive `switch` whose cases are one to three lines and hand off to a named function.

**Preconditions leave first, by guard, and the work follows unindented.** Each special case returns as soon as it is known; the general case is what remains. No `else` follows a `return`.

**Nesting is what gets removed.** A body is one level deep; a second level needs a reason and a third is rewritten: a transform in place of the loop, a filter in the loop header, `continue`, one `switch` over a tuple, a named function for an inner loop. No function inside a function, no type inside a type's body, no closure inside a closure; a helper is a private function beside its caller.

**A local is for a value read more than once.** A value that would be named only to be spent on the next line is written where it is spent.

**Arguments.** The subject comes first and the context last: `compile(expression, &context)`. Convenience forms delegate to one core: `delete(id)` is `delete([id])`. No argument selects behaviour: a boolean that switches what a function does is two functions.

**Statements are for effects and hot paths.** A local `var` and a loop appear where the function's job is to write, or where the loop runs a million times. State changes only behind `mutating` or `inout`.

**The code has the shape of the problem.** A grammar with twelve rules is a parser with twelve functions carrying the rules' names. Give the domain type operators and literals so the hard part reads like its specification: a formula is written as the formula, an instruction list as `[.load(1), .load(0), .div]`.

## Base types

**The time goes into the small type everything else stands on.** Before writing one, settle three things:

1. **Its one job**, in a sentence without "and".
2. **Its one assumption** about how it is used, chosen on purpose, and everything that assumption gives.
3. **Its guarantee**: what nobody downstream ever checks again because it exists.

- **It offers a few primitives that compose and knows none of its consumers.** What one caller needs goes in an extension or a type on top; the base type never absorbs it.
- **No fallbacks, no runtime checks.** A check written at run time means a type upstream is too loose. Tighten that type so the invalid value cannot be built: a constructor that only yields valid values, a sum type in place of a flag, an id resolved to an offset before the loop. `if x == nil`, `guard index < count`, `?? fallback`, `assert`, `try?` and every "just in case" branch inside the program are one defect. A check belongs at the boundary where raw input becomes a typed value, and nowhere after it.
- **The optimization lives in the type, and callers stay plain.** The layout is the performance work; the call site is still `store[offset, at: step]`.

## Design and redesign

- **A design is found in this order**: the topology (the forms the data takes and the arrows between them), then the nouns, then the verbs that come naturally with each noun, then constraints and edge cases one at a time.
- **An edge case is first tried as a noun**: a type, a case of a sum type, a named value. "Not found" is `UID.unknown`; "the first step behaves differently" is a second plan. One that needs a flag or a special path through three layers means the topology or the nouns are wrong.
- **Blast radius is limited by the design, never by avoiding redesign.** When a small change touches many files, the design is wrong there, and the design is what gets fixed.
- **A redesign goes all the way.** It replaces the old design everywhere in one change, however large. A redesign that reaches beyond the ask is proposed first, then done completely.
- **One version of everything.** No `legacyX`, `X2`, `newX`, adapter between shapes, deprecated alias, compatibility shim, or flag that keeps the old behaviour alive.
- **Every line runs.** No function, parameter, case, export or branch that nothing reaches, nothing kept for later, nothing commented out. Code is deleted with its last caller.

## Types

**A value that is one of several shapes is a sum type, and each case carries exactly its own data.**

```swift
enum Equation {
  case scalar(Expression)
  case matrix([UID], Expression)
  case elements([UID], [Expression])
}
```

Never a record with a `kind` and fields valid for only some kinds, and never a boolean paired with an optional. What every case can be asked (`dimensions`, `variables`) is a property on the type.

- **A `switch` over your own closed set lists every case.** No `default`: adding a case must stop the build everywhere that has to decide about it.
- **Two values that must not be mixed get two types.** `Angle`, never a `Float` that is radians here and degrees there. `Point - Point` is a `Vector`; `Point + Point` does not compile.
- **A value is normalized once, where it is built, and keeps every form it will be asked for.** A `Name` holds `canonical`, `original` and `display`; nothing downstream lowercases, trims or re-parses.
- **Fields are immutable, and only the owner holds a setter.** A value type by default; a reference type only for a long-lived machine with identity.
- **A capability is a small protocol, and capabilities compose in steps** (`Element`, then `Bound: Element`, then `Shaped: Bound`). Behaviour is written once against the capability. No class hierarchies.
- **An operation on a collection of a domain type belongs to that collection** (`[Point].segments`). A dictionary in a domain role is a named alias: `typealias Units = [Name: Unit]`.
- **Every core type prints itself in the form its reader thinks in.** A tree prints back as source text. Debugging and tests both read the print.

## Absence

Optionality is the last resort. Before a field or result is made optional, try in this order:

1. **Require it**, and let the boundary that builds the value supply the default, once.
2. **An empty collection.** An intersection returns `[Point]`, never `Point?`.
3. **A named sentinel on the type**: `UID.unknown`, `Rect.zero`.
4. **A case of the sum type** that says what the absence means.

An optional remains only where absence is a fact of the domain. A lookup returns one and it is resolved on the spot, into a value or a fault; an optional never crosses two layers.

**What an earlier layer settled is never checked again.** Where the type cannot say it, the guarantee is stated once and bluntly: `variables[id]!`, or `fatalError("DELAY3 is expanded before compilation")`. A defensive `?? []`, an `if let` around a guaranteed value, or a catch that carries on turns a broken guarantee into a wrong answer three layers away.

## Errors

- **A fault is a value from a closed hierarchy shaped like the domain**: `Fault.Cell.Formula.unknownVariable(text, location)`. It carries the offending text and where it sits, and says what is wrong with the input in the user's terms.
- **A stage returns its faults**: `Result<Expression, [Fault.Formula]>`, or the output with its faults attached. `throw` unwinds a recursion inside one type and becomes a result at that type's entry point.
- **Collect, and keep going.** One broken cell yields its faults and a placeholder (`.variable(.unknown, location)`), and every other cell is still resolved, so the user sees every problem at once.
- **A fault knows its own consequence.** `critical` and `lossy` are properties on the fault; a consumer asks `!faults.any(where: \.critical)`.

## Layers

- **Each stage is its own module with its own representation of the same concepts**, and dependencies run one way. The later representation is the more resolved one.
- **A stage is a type named for the job, with private state and one entry point; its output is a plain value.** `Parser(text, tokens)()` returns a tree; `Machine(for: executable).run()` returns a `Run`.
- **A conversion is the initializer of the type being built, in the layer that knows both**: `Program(from: sheet)`, never `sheet.toProgram()`.
- **What a stage needs to know arrives as an explicit context**, one struct per stage, whose maps are private and which answers questions (`context.id(for: name)`). Never a global, singleton or ambient state. A narrower scope is a copy with one thing changed; a scope that accumulates works on a copy and merges back.
- **Identity is assigned once, where a thing enters**, and is the key in every layer after.
- **Provenance rides in the data.** Every node carries the range of source text it came from, through every rewrite, so a fault raised three layers down points at the user's own characters.
- **Each fact is resolved by the first layer that has the information**, and cost is paid in the layer that runs once. Names become ids in the resolver, ids become offsets in the compiler; the hot loop does no lookup, no allocation and no check.

## Orchestration

Orchestration is composition chosen while the program runs. Use it only when the sequence is decided by data; otherwise compose functions and write no orchestrator. It has three parts that never blur:

| Part         | Is                                      | Knows                                         |
| ------------ | --------------------------------------- | --------------------------------------------- |
| the plan     | a value: a flat list of steps           | what happens and in what order                |
| the steps    | pure functions over one shared currency | how to do one thing                           |
| the executor | a loop and a dispatch                   | nothing about meaning; owns state and effects |

- **Every decision is made before the run and arrives as data.** The executor has no `if` about meaning. A new behaviour is a new plan, never a new branch in the loop.
- **Phases and modes are separate plans, never flags.**
- **Steps share one currency, so any step can follow any other.** A step never calls another step, never knows what ran before it, never sees the executor, and declares what it consumes and produces.
- **The executor owns every piece of state and every effect**, and reads as the lifecycle: a short entry and one flat exhaustive `switch` with one line per step.
- **Nothing in the run fails for a reason knowable beforehand.** Faults are found while planning.
- **What watches the run hangs on the executor's one dispatch**: tracing, progress, sampling. Results land in one typed place and consumers read views of it.

The same split fits a request pipeline, a build, a job runner, an agent loop: a planner returns the steps as a value, the steps share one signature, and a thin runner walks the list and owns the I/O, the clock, the randomness and the retries.

## Where knowledge lives

- **A fact about a case is a property on the closed set, written as one exhaustive switch** (`Builtin.arity`, `Opcode.consumes`). No consumer holds a table of its own.
- **A special form is built from the general ones, in the layer that removes it.** Inequality compiles to equality then `not`. Each later layer handles fewer cases than the one before.
- **A value that can be derived is derived in one place.** Store facts, derive views.

## Repetition

- **Code is extracted for what it means, never for what it looks like.** `panEnded` and `panCancelled` have the same body and are different events; they stay two functions.
- **Repetition that keeps the code plain stays.** A helper, generic or table-driven loop that removes lines and adds a concept the reader must learn first is worse code.
- **Extract when it is one fact**: a rule, a formula, a vocabulary. The test is the name. A plain name from the problem that every caller means the same thing by is one concept. A name that describes the code it replaced (`finishPan`, `applyStage`), or a function that needs a flag to serve its callers, is a shape; put the repetition back.

## Files

- **One type per file, named for the type.** An aspect of a large type is `Type+Aspect`. A folder is one concept, lowercase.
- **Inside a file: data, then construction, then one extension per concern**; printing last, private helpers at the bottom.
- **The narrowest visibility that works.** State is private.
- **Small general tools are extensions of the standard types in one shared utilities module** (`collect(\.id)`, `any(where:)`, `sorted(topologicalBy:)`). Search it before writing a loop.
- **A blank line separates setup, work and the return.** The project's formatter decides everything else.

## Tests

Method is in the engineering rules. What fits this style:

- **Breadth comes from reference scenarios**: real inputs with known outputs, run through the whole program, one line per scenario. A unit test is written where a scenario cannot isolate the fault: a foundation type, a parser, a piece of math.
- **The shapes**: a table of pairs and one loop; a round trip; parse, print and compare text; a slow direct implementation kept as the oracle for the fast one.
- **The foundation gets the density.** Ids, names, codecs and math primitives are tested exhaustively; leaf UI code is not.
- **Never written**: tautologies (the formula repeated in the assertion, a mock returning what it was told), tests of the type system, a test per getter or private helper, tests of the language or framework.
- **An oracle is proven by a wrong answer.** Feed a comparison, fixture or scorer a value that must fail and watch it fail before trusting it.

## Other languages

**TypeScript**

- A sum type is a discriminated union on `kind`; the facts about its cases are functions in the owning module with an exhaustive `switch` and no `default`, or a `Record<TheUnion, …>`.
- The module is the parent: it exports the short name (`Kind`, `Context`), and a file where two short names meet imports the module as a namespace (`token.Kind`).
- A wrapped primitive is a brand, minted only by its owner's parser.
- There are no labels, so a family shares the verb and the noun follows (`compileCell`, `compileRange`). Two or more arguments of one type go in an object: `rotate(point, { around: center, by: angle })`.
- A fault result is `{ ok: true, value } | { ok: false, faults }`. `throw` is for a broken guarantee.
- Fields are `readonly`. An extension on a collection is a function in the module that owns the element type.
- `?:` and `| undefined` follow the absence order; an early `if (!x) return` is the guard.
- An expression body is an arrow function without braces, a chain of `map`/`filter`/`reduce`, or a ternary.

**Rust** maps directly: `enum` with data, `match` without a wildcard arm on your own enums, `Result`, `impl` blocks per concern, newtypes for wrapped primitives, `unreachable!` naming the broken guarantee.

## Before handing code back

- Can the change be explained in two paragraphs, and did it delete as much as it added?
- Is every type, file and name one the problem asked for, in a plain word of the problem?
- Can any value of a new type exist that means nothing?
- Is there a runtime check, an optional or a fallback that a tighter type upstream would remove?
- Does a later layer check what an earlier one settled, or an earlier layer mention a later one?
- Did an edge case become a branch or a flag that could have been a noun?
- Is a fact about a case written anywhere other than on its type?
- Is anything extracted for its shape that means different things to its callers?
- Does every function take the nearest type it needs and return one other functions take?
- Could a body be one expression? Is anything nested a third level, declared inside something else, or a local read once?
- Does an executor hold a rule, or a step hold state or call another step?
- Does a fault raised here still point at the user's text?
- Does any older version of what this change replaced still exist, and does every line added run?
