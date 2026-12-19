# Keel, in full

`keel.md` beside this file is the rules of Keel. This file is the same design in full: the reasoning behind each rule, worked examples, the judgment calls, and what to refuse when working in code built this way. Read it before designing a module, before reviewing one, and whenever a rule in the short file seems to fight the case in hand.

Precedence is the same: a project's own rules and gates outrank both files, and a file with an established style keeps it. Examples are Swift, set in a small formula language and a geometry library; the forms for other languages are at the end.

## 1. Pipelines

A program is built as a pipeline. The work is split into layers, each with one job: take the data in one form and return it in the next. Data moves one way, and a layer reads only what the layer before it returned.

A problem too large to hold in your head becomes a row of problems that each fit. "Turn the text a person typed into numbers on a chart" is hard. "Split the text into words", "group the words into a tree" and "replace each name with the thing it names" are each easy.

The discipline that holds a pipeline together:

> Every layer removes one kind of uncertainty, and the type it returns records that the uncertainty is gone. No later layer re-checks what an earlier one settled, and no earlier layer knows the later ones exist.

| Layer    | Takes         | Returns                   | Settles                                       |
| -------- | ------------- | ------------------------- | --------------------------------------------- |
| scanner  | text          | tokens                    | where each word starts and ends               |
| parser   | tokens        | a tree of names           | structure and precedence                      |
| resolver | tree of names | a tree of ids             | which thing each name means                   |
| lowering | tree of ids   | a smaller tree            | special forms, rewritten into general ones    |
| compiler | tree          | instructions with offsets | evaluation order and where each value is kept |
| machine  | instructions  | numbers                   | the values                                    |

### Finding the layers

- **A boundary sits where the form of the data changes.** Text and tokens are different forms. A tree whose leaves are names and a tree whose leaves are ids are different forms, even though they look alike, because different questions can be asked of them.
- **One layer per uncertainty.** A layer that removes none is indirection; delete it. A layer that removes two is two layers; split it. Resolving names and expanding special forms are separate passes even though both walk the same tree.
- **A question is answered by the first layer that has the information.** Whether a name exists is known once every declaration has been read, so the resolver answers it. Where a value is stored is known once every variable's size is known, so the compiler answers it. Answering late pushes checks into layers that should not have them; answering early forces a layer to know about things downstream.
- **What crosses a boundary is a plain value.** A tree, a list of instructions, a table. Never a callback into the previous layer, never a handle that lets the next layer ask the previous one for more.

### What each layer owns

Each layer is its own module with its own types for the same concepts. The parser has an `Expression` and so does the resolver. They are different types with the same name, and the module says which. This looks like duplication and is the point: the resolver's `Expression` has no case that carries a name, so code written against it cannot be handed an unresolved one.

Dependencies run one way. A layer imports the layers before it and never the ones after. The shared vocabulary every layer speaks (ids, names, source locations, faults) lives in one small module at the bottom that depends on nothing.

### What the design buys

- **A bug has an address.** Print the data between two layers. The first layer whose output is wrong holds the bug.
- **A change has a place.** A feature is a change to the one layer that first has the information it needs, or a new layer between two others.
- **Each layer stays small**, because it handles one form of the data and one question about it.
- **A layer can be swapped.** Two machines that take the same instructions, a slow direct one and a fast one, check each other for free.

## 2. One feature through every layer

Arrays are a hard feature: a cell may hold a grid of values, formulas index into grids, and functions like `SUM` range over them. Followed layer by layer, the feature gets smaller at every step and is gone before the hot loop.

- **Scanner.** Nothing about arrays. It emits `[`, `]`, `*`, `:` as tokens like any other.
- **Parser.** `prices[north, *]` becomes one node, `.subscription(name, [Subscript])`, and a subscript is a sum type: `.expression`, `.position(Int)`, `.range`, `.wildcard`. A wildcard is legal only inside an array function, and the parser knows where it is, so a stray `*` is a fault here, with its location, and no later layer ever sees an illegal one.
- **Resolver.** Names become ids. A label such as `north` is replaced by its position in its dimension, as a literal number. An unknown dimension is a fault plus a placeholder (`.subrange(.unknown)`), and resolution carries on with the next subscript.
- **Lowering.** Inside an array function, a bare reference to an arrayed cell is rewritten as a subscription with one wildcard per dimension. From here on there is one way to say "all of it", not two.
- **Compiler.** A grid cell is compiled once per element. The context carries where the compiler stands: the cell, its dimensions and the flat index of the element being compiled. A subscript becomes arithmetic that produces a flat index. A wildcard is enumerated now: `SUM` over six elements is six loads followed by five adds.
- **Machine.** It executes `load`, `add`, `store`. It has no idea arrays exist.
- **Store.** An element is the cell's offset plus the element's flat index.

What to take from it:

- The feature's representation shrinks at every layer. A layer that makes it larger is doing a later layer's work.
- "Where am I" travels in an explicit context (the current cell, its dimensions, the current index), never in a global or in arguments threaded through twelve functions.
- Every fault is raised by the first layer that can know it, and carries the source location that came down with the node.
- The cost of generality is paid at compile time, once. The loop that runs a million times pays nothing for it.

## 3. Names

A name is the smallest piece of design. It is right when a reader who knows the problem and not the code can guess what the thing is.

**The more a design rests on a type, the plainer its name.** Base types are single nouns: `Fault`, `Name`, `Point`, `Table`, `Run`, `Token`, `Expression`. A second word is spent only further out, where a type specializes a base one or serves one corner: `LineSegment`, `ResolutionContext`, `GridlinesDrawer`. The shortest name in a module belongs to the type the module is about. When a base type seems to need two words, look for the single word first; the search usually finds the concept.

**A type that does one job is the job's agent noun.** `Scanner`, `Parser`, `Compiler`, `Mover`, `Resizer`, `Router`. Never `Manager`, `Helper`, `Service`, `Util`, `Handler`, `Info`, `Data`, `Impl`: those describe a position in the code and say nothing about the problem.

**A type is named under the one it belongs to.** `Token.Kind`, `Fault.Cell.Formula`, `Compiler.Opcode`, `Compiler.Context`, `Run.Metadata`. The word after the dot is the shortest one that is true there: `Kind`, never `TokenKind`. The name is nested and the declaration is flat, written as an extension of the parent's path and never indented inside the parent's body:

```swift
extension Compiler {
  enum Opcode { … }
}

extension Compiler.Context {
  enum Loop { case initial, main }
}
```

**One concept keeps one name in every layer.** `syntax.Expression`, `resolved.Expression`. Never `ParsedExpression`, `RawCell`, `CellModel`, `CellDTO`. A prefix or suffix that says which layer a type is in duplicates what the module already says.

**A function is one verb, and its arguments finish the sentence.**

| Call                                      | Reads as                              |
| ----------------------------------------- | ------------------------------------- |
| `point.distance(to: other)`               | the distance to the other             |
| `point.rotate(around: center, by: angle)` | rotate around the center by the angle |
| `ids.sorted(topologicalBy: graph)`        | sorted topologically by the graph     |
| `rect.inset(by: 4)`                       | inset by four                         |
| `context.resolve(element: name)`          | resolve the element                   |

Operations of one family share the verb and differ by what they take: `compile(cell:)`, `compile(range:)`, `compile(arrayed:)`; `offset(output:)`, `offset(score:)`. A second verb for the same act (`build`, `make`, `generate`, `process` beside `compile`) tells the reader there are two acts.

**Labels are prepositions**: `for`, `from`, `to`, `by`, `of`, `at`, `with`, `within`, `around`, `through`. `given` always introduces the context a function reads: `Expression.parse(text, given: context)`. The first argument has no label when its type says what it is: `Model(source)`, `Parser(text, tokens)`.

**The mutating operation is the bare verb; the one returning a new value is its participle or adjective.** `move(by:)` and `moved(by:)`, `snapped(to:)`, `rounded(places:)`, `applying(_:)`, `reversed`, `normalized`. A reader knows from the word alone whether the receiver changes.

**A property is a noun; a boolean is a bare adjective.** `critical`, `finished`, `direct`, `horizontal`, `enabled`, `locked`, `lossy`. `is` appears only where the bare word would read as a noun or names a case: `isEmpty`, `isQualified`, `isModule`. A derived fact is a property (`center`, `length`, `bounds`), never `getCenter()` or `calculateLength()`.

**A name is as long as its scope.** Single letters for math that ends within a few lines (`a`, `b`, `t`, `n`, `dx`, `dy`) and for the bindings of a one-line pattern match (`case let .binary(op, l, r, _)`). Short role words for locals: `left`, `right`, `start`, `kind`, `code`, `acc`. Spelled out when the value lives long or its meaning is not obvious where it is read: `indexWithMaxDistance`, `timeSinceFirstPulse`. A name never repeats its type: `nameString`, `itemsArray`, `userObject`.

**Pairs use a fixed vocabulary.** `origin` and `target` for a directed link, `source` for the thing being read from, `other` for a second operand of the same type, `lhs` and `rhs` in operators, `a` and `b` for two endpoints, `start` and `end`, `min` and `max`, `upstream` and `downstream`. A collection is a plural (`variables`), never `variableList`.

**A named value lives on its type.** `.zero`, `.main`, `.unknown`, `.pi`, `Angle.tau`. Never a free constant.

**An abbreviation is a name only when the field itself uses it.** `dt`, `lerp`, `pc`, `id`. Never `cfg`, `mgr`, `tmp`, `res`, `val`, `obj`.

## 4. Functions

### Why small functions that chain are the simple ones

A program is a set of types with functions between them. Seen that way the types only mark where functions start and end; the functions are the program. Two functions compose when one ends where the other starts, and a composition is a function nobody had to write.

Take five types and four functions, arranged two ways.

```
fan     f: A → B   g: A → C   k: A → E   h: C → D
chain   f: A → B   m: B → C   l: C → E   h: C → D
```

The fan derives one new function, `h∘g: A → D`. The chain derives five: `m∘f: A → C`, `h∘m: B → D`, `l∘m: B → E`, `l∘m∘f: A → E`, `h∘m∘f: A → D`. It even gives back the two functions the fan had to write (`g` is `m∘f`, `k` is `l∘m∘f`).

That makes "simple" countable: **a function is simpler the more ways it composes with the rest of the program.** Two small functions that compose in twenty ways are simpler than one that composes in ten, though they are more parts. Fewer lines and fewer functions are not the measure.

In practice:

- **A function takes the nearest type that holds what it needs.** Invoices come from payments, not from the user. A formatter takes the `Name`, not the document. A function that takes the root of everything composes with nothing but the root.
- **A long hop is a composition of short ones.** Before writing `A → E`, look for the functions that already compose into it.
- **A function returns a type other functions take.** One that returns nothing, a flag, or loose parts only its one caller understands ends every chain it joins.

### The whole body is one expression

The best function has no statements.

```swift
func contains(_ point: Point) -> Bool { point.distance(to: center) <= radius }

var bounds: Rect { map(\.bounds).union() }

init(from sheet: Sheet) { cells = sheet.cells.map(Cell.init).collect(\.id) }

var variables: Set<UID> {
  switch self {
  case let .variable(id, _): [id]
  case let .unary(_, e, _): e.variables
  case let .binary(_, l, r, _): l.variables.union(r.variables)
  case let .function(_, es, _): es.reduce([]) { $0.union($1.variables) }
  case .literal: []
  }
}
```

The forms an expression body takes:

- **A chain of transforms.** `map`, `flatMap`, `compactMap`, `filter`, `reduce`, `zip`, in place of a loop with an accumulator.
- **A `switch` that is the value**, one case per line.
- **A conditional that is the value.** A value chosen by a condition is assigned once from an `if` or `switch` expression, never declared empty and filled in branches.
- **Functions passed by name** where their type fits: `.map(Cell.init)`, `.compactMap(context.range(by:))`, `stack.binary(+)`, `stack.unary(abs)`. A field by key path: `\.id`.

The long functions are flat dispatchers: one exhaustive `switch` whose cases are one to three lines each and hand off to a named function.

### Preconditions, nesting, locals

**Preconditions leave first, in one guard, and the work follows unindented.**

```swift
func panBegan(at point: Point) -> Action {
  guard let router, let transformer, let diagram = diagrams?[router.selection] else { return .proceed }
  guard let element = diagram.bound.hit(transformer.convert(point)) else { return .proceed }

  router.select(element.id)
  return .consume
}
```

Each special case returns as soon as it is known, and the general case is whatever remains. No `else` follows a `return`.

**Nesting is what gets removed.** A function body is one level deep; a second level needs a reason and a third is rewritten.

Nested:

```swift
func hit(_ point: Point) -> Element? {
  if let diagram {
    for element in diagram.elements {
      if element.visible {
        if element.bounds.contains(point) {
          return element
        }
      }
    }
  }
  return nil
}
```

Flat:

```swift
func hit(_ point: Point) -> Element? {
  diagram?.elements.first { $0.visible && $0.bounds.contains(point) }
}
```

The tools, in the order to reach for them: a transform in place of the loop, `guard` for a precondition, a filter in the loop header (`for id in rates where direct(id)`), `continue` for a skip, one `switch` over a tuple for two conditions that decide together (`switch (stage, index)`), a named function for an inner loop.

Declarations follow the same rule. No function inside a function, no type inside a type's body, no closure inside a closure. A helper is a private function beside its caller and takes what it needs as arguments.

**A local is for a value read more than once.** A value named only to be spent on the next line is written where it is spent.

```swift
return [intersection(with: other.left), intersection(with: other.top)]
```

Never:

```swift
let left = intersection(with: other.left)
let top = intersection(with: other.top)
return [left, top]
```

### Arguments and overloads

**The subject comes first and the context comes last.** `compile(expression, &context)`.

**Convenience forms delegate to one core.** The variadic overload calls the array overload, which holds the body. `delete(id)` is `delete([id])`. A function taking one instruction wraps it and calls the one taking a block. There is one body to read and one to fix.

**No argument selects behaviour.** A boolean or an optional that switches what a function does is two functions with one name. Defaults are for tedium (a tolerance, a page size).

### Statements

**Statements are for effects and for hot paths.** A body that cannot be one expression is its guards, then the expression. A local `var` and a loop appear where the function's job is to write (emit instructions into a buffer, run the machine, change the document) or where the loop runs a million times. State changes only behind `mutating` or `inout`, so a reader finds every write by its mark.

### The code has the shape of the problem

A grammar with twelve rules is a parser with twelve functions carrying the rules' names: `expression`, `logical`, `equality`, `comparison`, `term`, `factor`, `unary`, `exponent`, `call`, `primary`. A reader who knows the grammar already knows the file.

**The hard part reads like its specification.** Give the domain type operators and literals so a formula is written as the formula:

```swift
case .payment:
  let (rate, periods, present, future) = (es[0], es[1], es[2], es[3])
  let growth = (1 + rate) ^ periods
  return compile(.condition(rate <=> 0, then: -(future + present) / periods, else: -(future + present * growth) / ((growth - 1) / rate)), &context)
```

`Expression` conforms to integer literals and defines `+`, `-`, `*`, `/`, `^` and the comparisons, so the textbook formula and the code are the same line. The same idea gives instruction lists written as array literals (`[.load(1), .load(0), .div, .abs]`), blocks joined with `+`, and builders that chain (`XML(named: "cell").attr("name", name).add(element: "doc", documentation)`).

## 5. Intentional types

This is the centre of the style. The time goes into a small type that everything else stands on.

**A base type is a few dozen lines that were thought about far longer than they took to write.** Its size is the result of the work. Before writing one, settle three things:

1. **Its one job.** A sentence without "and".
2. **Its one assumption.** What it takes as given about how it will be used, chosen on purpose.
3. **Its guarantee.** What nobody downstream ever has to check again because it exists.

A base type never grows by absorbing what its first caller happened to need.

### How a design is found

The order matters, because each step is cheap to change until the next one is built on it.

1. **Topology.** What the parts are and how data moves between them: the forms the data takes and the arrows from one form to the next. No fields yet, no functions, only the shape.
2. **Nouns.** The obvious types, each a single plain word. If a part of the topology has no obvious noun, the topology is not finished.
3. **Verbs.** For each noun, the verbs that come naturally with it. A point has a distance to another point; a rectangle contains; a scanner yields tokens. Say each call aloud as a sentence. A verb that sits awkwardly on its noun means the noun is wrong, and it is cheaper to find that out here than after the callers exist.
4. **Constraints and edge cases, one at a time.** For each, ask first whether it can be a noun: a type, a case of a sum type, a named value. Only an edge case that cannot be a noun becomes a branch, and then it lives in the one layer that owns it.
5. **When a constraint will not fit, go back.** An edge case that needs a flag, an optional or a special path through three layers is saying the topology or the nouns are wrong. Change them. Never bolt it on.

Edge cases that became nouns:

| Edge case                                        | The noun                                  |
| ------------------------------------------------ | ----------------------------------------- |
| "Not found"                                      | `UID.unknown`                             |
| A name with a module in front of it              | `Name.qualified`, beside `Name.entry`     |
| A cell with a separate formula per element       | `Equation.elements`                       |
| "All of this dimension"                          | `Subscript.wildcard`                      |
| Something that is either a rectangle or a circle | `Solid`                                   |
| The first step behaves differently               | a second plan                             |
| A problem that does not stop the model running   | `Fault.critical` is `false` for that case |
| A displacement, as opposed to a position         | `Vector`                                  |

An edge case that becomes a noun stops being a condition scattered through the code. It is one case, in one place, and the compiler makes every consumer decide about it.

### A case: the results store

Every value of every cell at every step of a run is kept, so any of them can be charted afterwards.

- **Job.** Hold computed values and hand one back given where it is.
- **Assumption.** Only the latest step is ever written. Earlier steps never change.
- **Guarantee.** Reading or writing a value is arithmetic, and a finished step is immutable.

From the assumption comes the layout: one flat buffer, a step after a step, each step holding every value side by side.

```
            cell 1         cell 2     …   cell N
step 0   │ v  v  v  │  v  v  │  …  │  v  │
step 1   │ v  v  v  │  v  v  │  …  │  v  │
step 2   │ v  v  v  │  v  v  │  …  │  v  │   ← the only row being written
```

And from the layout, the whole type:

```swift
struct Store {
  private let buffer: ManagedBuffer<Void, Double>
  private let stride: Int

  subscript(offset: Int, at step: Int) -> Double {
    get { buffer[step * stride + offset] }
    nonmutating set { buffer[step * stride + offset] = newValue }
  }
}
```

The assumption pays three times. Writing a step and reading the one before it touch neighbouring memory. Nothing is ever moved or reallocated, because the number of steps is known before the run. A reader can look at finished steps while the run continues, because they cannot change.

Finding a value is resolved in stages, each done by the layer that can do it once:

| From                 | To             | When                               |
| -------------------- | -------------- | ---------------------------------- |
| id                   | dense index    | when the plan is built             |
| index                | cell offset    | when the plan is built             |
| offset + element     | element offset | when an instruction is emitted     |
| element offset, step | memory         | in the loop: one multiply, one add |

**It leaves room.** Access by id, downsampling for display, read-only views for charts, scratch storage for a solver and scoring all sit on that subscript or reuse its layout. Each is its own extension or its own small type. None is inside `Store`, and none needed it changed.

**The optimization lives in the type, and callers stay plain.** The layout is the performance work. Done right, the limit is how fast the machine moves memory, and the call site is still `store[offset, at: step]`.

### Other base types built the same way

- **`Name`.** Job: identify a thing the user named. It is normalized once at construction and keeps three forms: `canonical` for comparison, `original` for writing back unchanged, `display` for the screen. Equality and hashing use the canonical form. Guarantee: nothing downstream lowercases, trims or re-parses a name.
- **`UID`.** Job: identity. A plain integer with two reserved values on the type, `.unknown` and `.main`. Guarantee: "not found" is a value, and a lookup table never needs an optional slot.
- **`Angle`.** Job: an angle. It stores radians and offers `degrees`, `normalized`, comparison and arithmetic. Guarantee: no function receives a bare number and guesses its unit.
- **`Point` and `Vector`.** A position and a displacement. The operators say what is legal: `Point - Point` is a `Vector`, `Point + Vector` is a `Point`.
- **`Location`.** A range of source text, carried on every tree node. Guarantee: any fault, however late, can point at what the user typed.

### Guarantees in the type layer

**No fallbacks, no runtime checks.** A check written at run time means a type upstream is too loose. Find that type and tighten it, so the invalid value cannot be built and the check has nothing left to test:

| The check                                 | The type that removes it                               |
| ----------------------------------------- | ------------------------------------------------------ |
| `if kind == .matrix && dimensions != nil` | a sum type whose `.matrix` case carries its dimensions |
| `guard index < count`                     | an offset computed by the layer that knows the sizes   |
| `if name.lowercased() == …`               | a `Name` normalized at construction                    |
| `if degrees { … } else { … }`             | `Angle`                                                |
| `if let cell = cells[id]` deep inside     | a resolved tree that holds only ids that exist         |
| `if phase == .initial` in a loop          | two plans, one per phase                               |

`if x == nil`, `guard index < count`, `?? fallback`, `assert`, `try?` and every "just in case" branch inside the program are one defect. A check belongs at the boundary where raw input becomes a typed value, and nowhere after it.

## 6. Types

**A value that is one of several shapes is a sum type, and each case carries exactly its own data.**

```swift
enum Equation {
  case scalar(Expression)
  case matrix([UID], Expression)
  case elements([UID], [Expression])
}

extension Equation {
  var dimensions: [UID] {
    switch self {
    case .scalar: []
    case let .matrix(dimensions, _), let .elements(dimensions, _): dimensions
    }
  }
}
```

Never a record with a `kind` and fields valid for only some kinds, and never a boolean paired with an optional. What every case can be asked (`dimensions`, `variables`, `size`) is a property on the type, so a consumer asks the type and does not match on it.

**A `switch` over your own closed set lists every case.** No `default` swallows the next one: adding a case must stop the build at every place that has to decide about it. The compiler then hands you the list of everything a new case touches.

**Two values that must not be mixed get two types.** The wrapper costs a few lines and removes a class of mistake for good.

**A value is normalized once, where it is built, and keeps every form it will be asked for.**

**Fields are immutable, and only the owner holds a setter.** `let` by default, `private(set)` for what the owning type changes. A value type by default. A reference type only for a long-lived machine with identity: a scanner's cursor, a virtual machine, a document under edit.

**A capability is a small protocol, and capabilities compose in steps.**

```swift
protocol Element { var id: UID { get } }
protocol Bound: Element { var bounds: Rect { get }; mutating func move(by vector: Vector) }
protocol Shaped: Bound { var position: Point { get set }; var size: Size { get set } }
protocol Named: Bound { var name: Name { get set } }
```

A concrete type lists the capabilities it has. Behaviour is written once against the capability as a default implementation, and constrained where it needs two: `extension Connectable where Self: Shaped`. There is no base class and no hierarchy to fit into.

**A view over many collections is asked by capability.** A document that keeps each kind of element in its own collection offers views such as `document.bound` and `document.named`, each presenting "everything that can be moved" or "everything that has a name" as one collection. Callers work against the capability and never list the kinds.

**An operation on a collection of a domain type belongs to that collection.** `[Point].segments`, `Collection<Rect>.union()`, `[Subscript].flatIndex(given:)`. A dictionary that plays a domain role is a named alias with its own initializer and properties: `typealias Units = [Name: Unit]`.

**A small result that stays in one file is a labelled tuple.** `(output: UID, cells: [Cell])`, `(window: Int, total: Int)`. It becomes a named type when it crosses a module boundary.

**Every core type prints itself in the form its reader thinks in.** A tree prints back as source text. An instruction list prints as a numbered listing with the stack depth beside each line. Debugging and tests both read the print.

## 7. Absence

Optionality is the last resort. Before a field or a result is made optional, try in this order:

1. **Require it**, and let the boundary that builds the value supply the real default: `equation ?? .scalar(0)` once, where the file is read.
2. **An empty collection.** An intersection returns `[Point]` with zero, one or two members, never `Point?`.
3. **A named sentinel on the type.** `UID.unknown`, `Rect.zero`, `Name.main`.
4. **A case of the sum type** that says what the absence means.

An optional remains only where absence is a fact of the domain: a lookup table a cell has or does not have, a size that means "derive it from the style".

**A lookup returns an optional and it is resolved on the spot**, into a value or into a fault. An optional never crosses two layers.

**What an earlier layer settled is never checked again.** The first choice is a type that makes the question impossible to ask. Where the language cannot say it, the guarantee is stated once and bluntly, with no fallback: `variables[id]!`, or a crash that names it:

```swift
case .delay3: fatalError("DELAY3 is expanded before compilation")
```

A fallback is the worst of the three options. A defensive `?? []`, an `if let` around a guaranteed value, or a catch that carries on turns a broken guarantee into a wrong answer three layers away, with nothing pointing back at the layer that broke its promise.

## 8. Errors

**A fault is a value from a closed hierarchy shaped like the domain.**

```swift
enum Fault {
  case cell(Name, Cell)
  case sheet(Sheet)
}

extension Fault {
  enum Cell {
    case formula(Formula)
    case unit(Unit)
    case duplicate(other: Name)
  }
}

extension Fault.Cell {
  enum Formula {
    case unknownVariable(String, Location)
    case unclosedParen(String, Location)
    case wrongArity(name: String, expected: ClosedRange<Int>, got: Int, Location)
  }
}
```

A fault carries the offending text and where it sits. It describes what is wrong with the input in the user's terms, never what the code was doing.

**A stage returns its faults.** `Result<Expression, [Fault.Formula]>`, or the output with its faults attached. `throw` is the way out of a recursive algorithm inside one type, converted to a result at that type's entry point; it never crosses a layer.

**Collect, and keep going.** One broken cell yields its faults and a placeholder, and every other cell is still resolved, so the user sees every problem at once:

```swift
case let .variable(name, location):
  guard let id = context.id(for: name) else {
    faults.append(.unknownVariable(name.original, location))
    return .variable(.unknown, location)
  }
  return .variable(id, location)
```

**A fault knows its own consequence.** `critical` (the model cannot run) and `lossy` (saving loses data) are properties on the fault, written as one switch. A consumer asks: `runnable = !faults.any(where: \.critical)`.

## 9. Contexts

What a stage needs to know arrives as an explicit value, one struct per stage: `ReadContext`, `ResolutionContext`, `LoweringContext`, `Compiler.Context`.

**Its maps are private and it answers questions.**

```swift
struct ResolutionContext {
  private let cells: [Name: UID]
  private let ranges: [Name: Range]

  func id(for name: Name) -> UID? { cells[name] }
  func range(by name: Name) -> Range? { ranges[name] }
  func duplicate(of name: Name, id: UID) -> Name? { … }
}
```

The questions are named for what the caller wants to know. The caller never sees how the answer is stored, so the storage can change without touching a caller.

**A read-only context is passed by value; one that accumulates is passed `inout`.** The signature says which.

**A narrower scope is a copy with one thing changed.** `context.clone(variable: id)`, `context.clone(stepDelta: delta)`. The outer scope is untouched when the inner one ends, with nothing to restore.

**A scope that accumulates works on a copy and merges back.** `var inner = context`, compile with it, then `context.merge(inner)`. The merge is the one visible place where the inner scope's results join the outer.

Never a global, a singleton, or ambient state. A function's inputs are its arguments.

## 10. Orchestration

Composition is fixed when the code is written. Orchestration is composition chosen while the program runs. Reach for it only when the sequence is decided by data; when the sequence is known as the code is written, compose functions and write no orchestrator.

It has three parts, and they never blur:

| Part         | Is                                      | Knows                                         |
| ------------ | --------------------------------------- | --------------------------------------------- |
| the plan     | a value: a flat list of steps           | what happens and in what order                |
| the steps    | pure functions over one shared currency | how to do one thing                           |
| the executor | a loop and a dispatch                   | nothing about meaning; owns state and effects |

A bytecode machine is the model:

```swift
func run() {
  eval(initial, at: 0)
  for step in 1 ..< iterations { eval(main, at: step) }
}

private func eval(_ code: Code, at step: Int) {
  var pc = 0
  while pc < code.count {
    switch code[pc] {
    case let .push(value): stack.push(value)
    case let .load(offset): stack.push(output[offset, at: step])
    case let .store(offset): output[offset, at: step] = stack.pop()
    case let .jump(distance): pc += distance
    case .add: stack.binary(+)
    case .abs: stack.unary(abs)
    }
    pc += 1
  }
}
```

- **Every decision is made before the run and arrives as data.** Order, branches, where each value is read and written, which variant of an algorithm applies. The executor has no `if` about meaning. A new behaviour is a new plan, never a new branch in the loop.
- **Phases and modes are separate plans, never flags.** Initialization and the main step are two programs run by one executor. The four stages of an integration step are written into the plan one after another. The executor never asks which phase it is in.
- **Steps share one currency, so any step can follow any other.** Every operation takes its inputs from the stack and leaves its result there. A step never calls another step, never knows what ran before it and never sees the executor. This is composition again, with the stack standing in for the types.
- **A step declares what it consumes and produces.** From those two numbers the planner knows the deepest the stack ever gets, so the stack is allocated once at exactly that size and the loop never checks a bound.
- **The executor owns every piece of state and every effect.** Stack, output buffer, scratch storage, step counter, random generators. A value crosses from one step to the next only through the executor.
- **Nothing in the run fails for a reason knowable beforehand.** Faults are found while planning. The executor receives only plans that can run.
- **The executor reads as the lifecycle.** Its entry is a few lines. Its dispatch is one flat exhaustive `switch` with one line per step: take the inputs from where they are, apply the function, put the result where it goes.
- **What watches the run hangs on the executor, once.** Every step passes through one dispatch, so tracing (the last hundred steps with their operands, dumped when a value goes bad), progress and sampling are added there, never inside a step, and the tracing is compiled out of release builds.
- **Results land in one typed place, and consumers read views of it.**

The cost of a plain executor is a long planner. Every variation was pushed out of the loop and into the code that writes the plan, so that code is long, flat and repetitive, and that is the right place for it.

The same split fits anything that sequences work: a request pipeline, a build, a job runner, an agent loop. A planner returns the steps as a value, the steps are functions with one signature, and a thin runner walks the list and owns the I/O, the clock, the randomness and the retries.

## 11. Where knowledge lives

**A fact about a case is a property on the closed set, written as one exhaustive switch.**

```swift
extension Builtin {
  var arity: ClosedRange<Int> {
    switch self {
    case .pi, .time: 0 ... 0
    case .abs, .sqrt, .sum: 1 ... 1
    case .max, .min: 1 ... 2
    case .payment: 4 ... 4
    }
  }
}
```

The parser checks `builtin.arity ~= arguments.count` and holds no table of its own. Membership is a static list on the type: `Builtin.array`, `Builtin.macro`. When a second place needs to know something about a case, the fact moves onto the type and both read it.

**A special form is built from the general ones, in the layer that removes it.** Inequality compiles to equality then `not`. A third-order smooth is three first-order smooths chained. A pulse, a ramp and a payment are compiled by constructing the general expression and compiling that. Each later layer handles fewer cases than the one before.

**A value that can be derived is derived in one place.** A code block tracks its own stack depth as instructions are added. Nobody recomputes it and nobody passes it alongside.

## 12. Repetition

**Code is extracted for what it means, never for what it looks like.** Two passages with the same shape that do different things stay two passages. `panEnded` and `panCancelled` have the same body and are different events. The `move(by:)` of a shaped element and of a rectangular one are two definitions that agree today. Merging them ties together things that change for different reasons, and the shared function ends up named for its shape (`finishPan`, `applyStage`) because nothing in the problem has that name.

**Repetition that keeps the code plain stays.** The four stages of a Runge-Kutta step are four blocks a reader checks against the formula line by line. A view over eight kinds of element lists the eight. A parameterized helper, a generic or a table-driven loop that removes those lines and adds a concept the reader must learn first is worse code.

**Extract when it is one fact.** A rule, a formula, a vocabulary, a fact about a case is written once, where everything reads it.

The test, before extracting:

1. Name the function for something in the problem. If the only honest name describes the code it replaces, stop.
2. Ask whether every caller means the same thing by it. If one caller would change it and another must not, stop.
3. Ask whether it needs a flag or an optional to serve its callers. If it does, stop.
4. Ask whether a reader must now learn a concept that was not there before. If the concept is not worth teaching, stop.

Passing all four is one fact, and it is extracted. Failing any is a shape; leave the repetition, or put it back.

## 13. Performance

- **Cost is paid in the layer that runs once.** Offsets, sizes and stack depths are computed while building and stored. The hot loop does no lookup, no allocation and no check.
- **The layout is the optimization.** Choose what is contiguous by what is read together. One flat allocation whose size is known before the run beats any structure that grows.
- **The store, not its callers, carries the trick.** A caller of a fast type writes the obvious line.
- **Display reads a summary.** A chart of a million steps reads a downsampled copy that keeps the minimum and maximum of each window, in the order they occurred, so the shape of the curve survives.
- **Instrumentation exists only in debug builds**, and lives in the one place every operation passes through.
- **A claim about speed is a measurement.** Reasoning about what "should" be the bottleneck is a hypothesis until a benchmark says so.

## 14. The platform edge

- **The core is portable and the shell is thin.** Parsing, resolving, compiling, running and laying out know nothing of the windowing toolkit. The shell draws, forwards input and owns the window.
- **The core declares the protocol it needs, and the platform conforms.** An `Undoer` with begin, end and register; a `Pointer` that can push and pop a cursor. The platform's own manager is made to conform in one line at the edge. The core never imports the platform to get a service.
- **An interaction is an object named for it.** `Mover`, `Resizer`, `Router`. Each implements the small delegate protocol of the gesture it handles, holds only the state of the gesture in progress, and changes the document through the document's own operations.
- **State changes record themselves.** A stored property's observer registers its own undo, so no caller remembers to.

## 15. Files, modules, packages

- **One type per file, named for the type.** An aspect of a large type is `Type+Aspect` (`Compiler+Opcode`, `Run+Metadata`). A folder is one concept, lowercase: `compiler/`, `run/`, `render/`, `behavior/`.
- **Inside a file: data, then construction, then one extension per concern.** Stored fields first, initializers next. Derived properties, operations, parsing and each protocol conformance get their own extension; printing is last; private helpers sit at the bottom in a private extension.
- **The narrowest visibility that works.** State is private. Import the one symbol a file uses (`import struct parser.Table`) when the module is large.
- **Packages are cut by what they depend on.** Extensions of the standard types in one utilities package. Math primitives in another. The engine in a third, one target per layer. Platform-specific editors and the app shell on top. Lower packages never learn the names of higher ones.
- **Small general tools are extensions of the standard types.** `collect(\.id)` turns a sequence into a dictionary, `any(where:)`, `[safe: index]`, `sorted(topologicalBy:)`. Search that module before writing a loop.
- **A blank line separates setup, work and the return.** The project's formatter decides everything else.
- **What the code cannot state goes in the module's README**: the grammar a parser implements, the layout of a buffer, the assumption a base type is built on, the section of a standard a branch follows, a unit or an index base.

## 16. Tests

Method is in the engineering rules. What fits this style:

**Breadth comes from reference scenarios, not from a test on every part.** A large collection of real inputs with known outputs, run through the whole program, covers more per hour than unit tests ever do. Each scenario is a folder with the input and the output a reference produced, and a one-line test named for it. A unit test is written where a scenario cannot isolate the fault: a foundation type, a parser, a piece of math.

The shapes:

- **A table of pairs and one loop.** `[("a*b/c", "a * b / c"), ("a[1.0]", "a[1]")]`. Each row is a case, and a new case is a new row.
- **Round trips.** Decode the fixture, encode it, compare with the input.
- **The print is the oracle.** Parse, print, compare text. A failure shows two readable strings.
- **Two implementations check each other.** The slow direct implementation of a hard algorithm stays in the tree as the oracle for the fast one, and both run over every scenario.
- **The foundation gets the density.** Ids, names, codecs and math primitives are tested exhaustively; leaf UI code is not.

**A test exists because it can fail for a reason someone cares about.** These are never written:

- **Tautologies.** The implementation's formula repeated on the other side of the assertion, a mock asserted to return what it was told to, a constructor asserted to store what it was given.
- **Tests of the type system.** That an enum has its cases, a function returns its declared type, a required field is present, a `switch` is exhaustive. The compiler already refuses the failure.
- **Tests too granular to mean anything.** One per getter, per one-line function, per private helper. A function whose body is its specification is covered by the scenario that uses it.
- **Tests of the language or the framework.** That `map` maps, that a library parses what it documents.

**An oracle is proven by a wrong answer.** Before trusting a comparison, a fixture or a scorer, feed it a value that must fail and watch it fail. A tolerance is relative to the size of the number it judges.

## 17. Where the time goes

Time is finite, and this style spends it on purpose.

- **It goes into what everything stands on.** Base types, the layer boundaries, the names. An hour there is repaid by every line written afterwards.
- **It does not go into ceremony.** No abstraction ahead of a second real use, no test that cannot fail for a reason anyone cares about, no wrapper around something that already reads well.
- **Repetition is allowed to stand** where removing it costs clarity.
- **A feature not built yet is absent.** No framework waits for it and no hook is left for it.
- **Breadth of checking beats depth of ceremony.** One set of real scenarios that exercises the whole program is worth more than a test file beside every source file.

### Redesign

**Code bravely.** When a better design is found, the code is rewritten to it, whether that is fifty lines or half the program. A design that is known to be wrong and left in place costs more every day than the rewrite costs once.

**Blast radius is limited by the design, never by avoiding redesign.** What keeps a change local is decided long before the change:

- a function that takes the nearest type, so a change to the root does not reach it;
- layers that depend one way, so a change stops at the next boundary;
- one place per fact, so a fact changes in one place;
- small base types with a stated job, so what depends on them depends on little.

When a small change touches many files, that is information: the design is wrong there. The design is what gets fixed, and the change after that is small.

**A redesign goes all the way.** It replaces the old design everywhere in one change. The size of a diff is not the risk. The risk is a codebase that holds two designs, where every reader has to learn both, every fix has to land twice, and nobody is sure which one runs.

How a redesign is carried:

1. Say that it is a redesign and what the new design is. When it reaches beyond what was asked, propose it and wait.
2. Change the type at the base. Let the compiler list every place that now has to decide: exhaustive switches and precise types turn the migration into a worklist.
3. Migrate every caller.
4. Delete the old design in the same change.
5. Run the reference scenarios.

**One version of everything.** Never an old path beside the new one:

- no `legacyX`, `X2`, `newX`, `XOld`;
- no adapter between the old shape and the new one;
- no deprecated alias or re-export kept so old imports still resolve;
- no flag, environment variable or parameter that keeps the old behaviour alive;
- no second parser branch for the old stored shape, when a migration can rewrite the data once.

**Every line runs.** Nothing exists that the running program never reaches:

- no function, type, parameter, case or export without a caller;
- no branch for a situation that cannot occur;
- no code kept for later, and none commented out. The history keeps it.

Code is deleted with its last caller, in the same change.

What an agent does by reflex, and must not: make the change small by working around the design; add a wrapper, a special case or an optional parameter so existing callers need not change; migrate the callers it happened to touch and leave the rest; keep the old function "to be safe". Each of these lowers the diff and raises the cost of everything afterwards.

## 18. Working in code like this

An agent or a reviewer meeting this style will be tempted to improve it in ways that damage it. Refuse these:

- **Extracting look-alike blocks** into a parameterized helper. Apply the four questions in section 12 first.
- **Adding a defensive check** (`guard`, `?? default`, `if let`, `try?`) below a boundary. Find the loose type and tighten it.
- **Making a field optional** to get past a case. Walk the absence order in section 7.
- **Adding a flag or an optional parameter** to an existing function to serve a new caller. Write the second function.
- **Growing a base type** with what one caller needs. Put it in an extension or a new type on top.
- **Replacing a small purpose-built type** with a general one from a library because it looks hand-rolled. It was built on an assumption; find the assumption first.
- **Renaming for explicitness.** `Kind` to `TokenKind`, `Run` to `SimulationRunResult`.
- **Adding a branch to an executor.** Change the plan.
- **Adding a unit test per function**, a comment per line, or a wrapper class per dependency.
- **Splitting a flat dispatcher** into a class per case.
- **Shrinking a change by working around the design.** A wrapper, a special case or an optional parameter added so callers need not change.
- **Leaving the old path beside the new one**, or leaving anything behind that nothing calls.

And when judging it:

- **A criticism is a claim until it is measured.** Run the code, count the cases, time the loop. What looked like a flaw on reading is often a deliberate trade.
- **Ask what the repetition, the missing check or the unusual type is buying** before calling it a defect.
- **Judge against the time one person had**, and against what the code does, never against a version with unlimited time.
- **Say which findings were run and which were read.**

## 19. Case studies

Each of these is a small design worth copying whole. Read them as answers to "what does this style look like when the problem is real".

### 19.1 A scanner

```swift
final class Scanner {
  private let source: String
  private var current: String.UnicodeScalarIndex
  private var finished = false

  init(for source: String) {
    self.source = source
    current = source.unicodeScalars.startIndex
  }
}

extension Scanner: Sequence, IteratorProtocol {
  func next() -> Result<Token, Fault.Formula>? { … }
}
```

- **It is a class because it is a cursor.** One long-lived thing with a position that advances. Everything it produces is a value.
- **It is a sequence.** Conforming to the standard protocol means the rest of the program consumes it with a plain `for`, and every standard transform works on it. A type that joins a protocol everyone already speaks composes with everything for free.
- **A fault is an element.** The sequence yields `Result<Token, Fault>`, so the consumer decides whether to stop at the first fault or collect them all.
- **A token is three facts**: its `kind` (a closed set), its `location` in the source, and its `lexeme` where the text matters.
- **`next()` is one flat switch on the character ahead**, one line per case: `case "+": consume(.plus, at: index, length: 1)`. Two-character tokens look one further and still fit on a line each.
- **The helpers are a pair with one body.** `advance(until:)` holds the loop; `advance(while:)` calls it with the condition negated.
- **Locations are reported in the user's coordinates.** The scanner works over a lower-level view of the string because that is what makes scanning correct, and converts every position back to the string the user typed. A layer may work in whatever representation suits it; what it reports is in the terms of whoever will read the report.

### 19.2 A recursive-descent parser

The grammar is written once, as the list of rules, and each rule is a function of the same name.

```swift
private func term() throws -> Expression {
  let start = peek.location.lowerBound
  var left = try factor()

  while match(.plus, .minus) {
    let kind = previous.kind
    let right = try factor()
    left = .binary(kind == .plus ? .add : .sub, left, right, start ..< previous.location.upperBound)
  }

  return left
}
```

- **Four primitives carry the whole parser**: `peek` (the token ahead), `previous` (the one just taken), `match(kinds…)` (take it if it is one of these) and `consume(kind) { fault }` (take it or fail with this fault). Every rule is written in those four words, so every rule reads the same way.
- **Precedence is the call order.** `term` calls `factor`, `factor` calls `unary`. There is no precedence table to keep in step with the code.
- **Every node is built with its location**, from where the rule started to where it ended.
- **`throw` stays inside.** Unwinding a deep recursion is what exceptions are for. The one public entry catches and returns a `Result`, so no caller of the parser ever writes `try`.
- **What is legal depends on where you are, and the parser knows where it is.** A reference to the current cell is allowed only inside certain functions. The parser keeps that permission as state, sets it on entering such a function and restores it on leaving with `defer`. An illegal use is a fault raised right here, with its location, and no later layer needs to know the rule exists.
- **It is a single-purpose object, so calling it is its only verb**: `Parser(text, tokens)()`.

### 19.3 Resolving names

Resolution walks the parser's tree and returns the resolver's tree. Everything in section 8 about collecting faults is this layer's daily work. Two details are worth copying:

- **A label is replaced by what it denotes.** A named element of a dimension (`north`) becomes its position as a literal. After this layer nobody carries a table of labels around.
- **A failed lookup still returns a node.** `.variable(.unknown, location)` keeps the tree whole, so the walk continues and finds the next fault too. The sentinel is safe because a model with a critical fault is never handed to the compiler.

### 19.4 Lowering a special form

Some functions are too rich to be instructions. A smoothing function has memory: it needs a hidden running value and a rule for updating it. It is rewritten into ordinary cells before the compiler runs.

```swift
struct Macro {
  let output: UID
  let cells: [Cell]
}

extension Macro {
  static func smooth(_ input: Expression, over time: Expression) -> Macro {
    let (output, change) = (UID.random(), UID.random())
    return Macro(output: output, cells: [
      Cell(rate: change, (input - .variable(output)) / time),
      Cell(level: output, input, inflows: [change]),
    ])
  }
}
```

- **The call in the tree becomes a reference to the macro's output**, and the generated cells join the program like any others. The compiler cannot tell a generated cell from one the user wrote, so it has no case for smoothing at all.
- **The definition is the textbook definition.** Because `Expression` has operators, `(input - output) / time` is the formula as a person would write it.
- **A higher order is the first order, chained.** Order three is three first-order smooths, each fed by the one before. One definition, composed.
- **Fresh identities come from the same place as all others.** A generated cell gets a random id, so it can never collide with a user's.
- **Provenance survives the rewrite.** The expansion records, for each input, the path through the generated cells to the output. A question asked in the user's terms ("what does this cell depend on") still gets an answer in the user's terms, even though the program now contains cells the user never wrote.

### 19.5 Emitting instructions

**A block of code is its own small type.** It wraps the list of instructions, tracks the stack depth as instructions are added, can be written as an array literal and joined with `+`. Everything that emits code builds these and returns them.

**A branch is a few jumps, written once.**

```swift
private func branch(then yes: Code, else no: Code) -> Code {
  [.iffalse(jump: yes.count + 1)] + yes + [.jump(no.count)] + no
}
```

**An instruction is specialized by how much is known when it is written.** There are three ways to load a value:

| Instruction | Known when the plan is written | Left for the run             |
| ----------- | ------------------------------ | ---------------------------- |
| static      | which element, which step back | nothing                      |
| indexed     | which cell, which step back    | the element (from the stack) |
| dynamic     | which cell                     | the element and the step     |

The compiler picks the first one that is true. Almost every load is static, so almost every load is a single read. The general instruction exists for the rare formula that needs it, and nothing else pays for it.

**Where the compiler stands is in its context.** The cell being compiled, its dimensions, the element index, the stage of the integration step, how many steps back a history function is looking. A history function compiles its argument with `context.clone(stepDelta: …)`, and every load inside comes out reading the past, with no load-site knowing why.

### 19.6 A stack

```swift
struct Stack: ~Copyable {
  private var items: UnsafeMutableBufferPointer<Double>
  private var top = 0

  init(size: Int) { items = .allocate(capacity: size) }
  deinit { items.deallocate() }

  mutating func push(_ value: Double) {
    items[top] = value
    top += 1
  }

  mutating func pop() -> Double {
    top -= 1
    return items[top]
  }

  mutating func unary(_ operation: (Double) -> Double) {
    items[top - 1] = operation(items[top - 1])
  }

  mutating func binary(_ operation: (Double, Double) -> Double) {
    top -= 2
    items[top] = operation(items[top], items[top + 1])
    top += 1
  }
}
```

- **The type states the ownership.** It cannot be copied, it owns its memory, and it frees it when it goes. Nobody has to remember.
- **Its size comes from the plan.** No growth, no bound check.
- **`unary` and `binary` take the function.** That is what makes every arithmetic instruction a single line in the machine: `case .add: stack.binary(+)`, `case .sqrt: stack.unary(sqrt)`. The stack knows how values move; the functions know what to compute; neither knows the other.

### 19.7 A geometry library

- **Each type is a value with two or three stored fields.** `Point` (a coordinate pair), `Vector` (a displacement), `Size`, `Rect` (origin and size), `Circle` (center and radius), `LineSegment` (`a` and `b`), `Angle` (radians).
- **Everything else is derived.** A rectangle offers `center`, `minX`, `midX`, `maxX`, `topLeft`, `bottomRight`, `topCenter`, `left`, `top`, `edges`. Each is one expression. A caller never does the arithmetic, so no two callers do it differently.
- **Construction has the forms callers have data for.** `Rect(origin:size:)`, `Rect(center:size:)`, `Rect(a:b:)` from two corners. `Angle(radian:)`, `Angle(degrees:)`. All of them end in the same stored fields.
- **An operation returns a new value.** `inset(by:)`, `offset(dx:dy:)`, `union(with:)`, `snapped(to:)`, `applying(_:)`.
- **One verb, many pairs.** `intersection(with:)` exists for every pair of shapes and always returns `[Point]`. The implementation lives on one side and the other side delegates: `rect.intersection(with: segment)` is `segment.intersection(with: rect)`.
- **"Either of these shapes" is a sum type.** `Solid` is `.rect` or `.circle`, and its operations are switches that hand off to the shape.
- **A tolerance is a defaulted label.** `segment.contains(point, within: 0.001)`.
- **Operations on many are on the collection.** `[Point].segments`, `[Point].simplify(to:)`, `Collection<Rect>.union()`.

### 19.8 A unit as a map of powers

Dimensional analysis needs to multiply, divide and compare units such as `meters / second²`. The representation decides how hard that is.

```swift
typealias Unit = [Name: Int]
```

`meters / second²` is `[meters: 1, seconds: -2]`. Multiplying two units adds the powers. Dividing subtracts them. Raising to a power scales them. Two units are the same when the dictionaries are equal. Dimensionless is the empty dictionary.

**Choose the representation in which the operations are trivial.** A tree of unit expressions would need a simplifier, a normal form and an equality algorithm. The map needs none of them, because it is already the normal form. When a type's operations are turning out hard, the representation is wrong.

### 19.9 A lookup table

A function given as points on a chart, read at any `x`.

```swift
struct Table {
  enum Kind { case continuous, extrapolate, discrete }

  let kind: Kind
  let points: [Point]
}

extension Table {
  subscript(x: Double) -> Double {
    let (first, last) = (points.first!, points.last!)

    if x <= first.x { return kind == .extrapolate ? lerp(x, first, points[1]) : first.y }
    if x >= last.x { return kind == .extrapolate ? lerp(x, points[points.count - 2], last) : last.y }

    let index = index(of: x)
    if points[index].x == x { return points[index].y }

    return kind == .discrete ? points[index - 1].y : lerp(x, points[index - 1], points[index])
  }
}
```

- **Reading it is a subscript**, because that is what reading a table is.
- **The edges leave first**, one per line, and the general case is what remains.
- **The three kinds are a closed set**, and the difference between them is visible in exactly the lines where they differ.
- **The search and the interpolation are private functions beside it**, each a few lines.
- **Construction normalizes.** A table given as evenly spaced `y` values and a range is turned into explicit points when it is built, so reading has one form to deal with.

### 19.10 A codec

A file format is read and written by the types themselves.

```swift
extension Cell: Codable {
  init(from xml: XML, _ context: inout ReadContext) throws {
    name = try xml.attr("name")
    id = context.register(element: name)
    equation = try Equation(from: xml, &context)
    documentation = try? xml.decode("doc")
    inflows = xml.descendants("inflow").map { context.resolve(element: Name($0.value)) }
  }

  func encode(_ context: inout WriteContext) -> XML {
    XML(named: "cell")
      .attr("name", name.original)
      .attr("access", access)
      .add(element: "doc", documentation)
      .add(inflows.map { XML(named: "inflow", context.name(of: $0)) })
      .embed(equation, &context)
  }
}
```

- **Decoding is the initializer and encoding is one chained expression.** The two sit together and mirror each other line for line.
- **The builder absorbs absence.** `attr(_:_:)` and `add(element:_:)` take an optional and do nothing for `nil`, so the chain never breaks into `if let`.
- **The context turns names into identities.** `register(element:)` is called where a thing is declared; `resolve(element:)` where it is referred to. A reference met before its declaration gets an id now, and the declaration receives the same id when it arrives. Forward references are solved by the context, and no second pass exists.
- **The test is a round trip**: decode a fragment, encode it, compare with the input.
- **A handful of small protocols cover the variations** (with or without a context, as its own element or embedded in its parent), each with two requirements.

### 19.11 A document under edit

- **The document is the one reference type**, because it has identity and is edited in place. Everything inside it is a value.
- **Each kind of element has its own collection, keyed by id.** Setters are not public; the document changes through its own operations.
- **Operations are grouped by concern, one file each**: lifecycle (`insert`, `delete`), shaping (`move`, `resize`), naming, equivalence.
- **A cascade is written out step by step.** Deleting elements also deletes the aliases that pointed at them, the connectors that touched them, and removes them from every group and every flow that referenced them. Each consequence is a few lines, in the order it happens, in one function a reader can check against the rule.
- **Every stored collection registers its own undo** in its observer. An operation that makes many changes opens a group, makes them, and closes it.
- **Views by capability** (`document.bound`, `document.named`) let an interaction ask "what is under this point" without knowing the kinds.

### 19.12 Order of evaluation

- **The dependency graph is derived, never stored.** A cell's formula has a property listing the ids it reads; the graph is that property mapped over every cell.
- **Ordering is a general tool.** `ids.sorted(topologicalBy: graph)` is an extension on any collection of comparable, hashable things, kept with the other small tools, with no knowledge of cells.
- **It runs once, when the compiler is built**, and the result is the order instructions are emitted in.
- **Two orders give two plans.** Initialization evaluates everything in dependency order. The main step evaluates levels first and rates after. One sort, two inputs.

## 20. Idioms, before and after

**A flag and an optional become a sum type.**

```swift
struct Dimension { var isNamed: Bool; var size: Int?; var labels: [Name]? }
```

```swift
enum Kind { case indexed(size: Int), named([Name]) }
```

**A getter becomes a property.**

```swift
func getSize() -> Int { … }
```

```swift
var size: Int { … }
```

**A loop with an accumulator becomes a transform.**

```swift
var ids: [UID: Cell] = [:]
for cell in cells { ids[cell.id] = cell }
```

```swift
cells.collect(\.id)
```

**A declared-then-filled value becomes one assignment.**

```swift
var anchor: Point?
if nearTopLeft { anchor = rect.bottomRight } else if nearTopRight { anchor = rect.bottomLeft }
```

```swift
anchor = if nearTopLeft { rect.bottomRight } else if nearTopRight { rect.bottomLeft } else { nil }
```

**A type-tagged name becomes a nested one.**

```swift
enum TokenKind { … }
struct CompilerContext { … }
```

```swift
extension Token { enum Kind { … } }
extension Compiler { struct Context { … } }
```

**A layer-tagged name becomes a module.**

```swift
struct ParsedExpression { … }
struct ResolvedExpression { … }
```

```swift
syntax.Expression
resolved.Expression
```

**A conversion method becomes an initializer on the target.**

```swift
sheet.toProgram()
```

```swift
Program(from: sheet)
```

**A boolean parameter becomes two functions.**

```swift
func resize(_ rect: Rect, uniform: Bool) -> Rect
```

```swift
func resized(to point: Point) -> Rect
func resizedUniformly(to point: Point) -> Rect
```

**A free constant becomes a named value on the type.**

```swift
let mainModelID: UID = 1
```

```swift
extension UID { static let main: UID = 1 }
```

**A thrown error crossing a layer becomes a result.**

```swift
func parse(_ text: String) throws -> Expression
```

```swift
static func from(_ text: String) -> Result<Expression, Fault.Formula>
```

**A table beside the enum becomes a property on it.**

```swift
let arities: [Builtin: ClosedRange<Int>] = [.abs: 1 ... 1, .max: 1 ... 2]
```

```swift
extension Builtin { var arity: ClosedRange<Int> { switch self { … } } }
```

**A global becomes a context argument.**

```swift
let id = Registry.shared.id(for: name)
```

```swift
let id = context.id(for: name)
```

**A check repeated downstream becomes a guarantee upstream.**

```swift
func compile(_ expression: Expression) { guard isResolved(expression) else { return } … }
```

```swift
func compile(_ expression: resolved.Expression) { … }
```

**A special case in the executor becomes a different plan.**

```swift
if step == 0 { runInitial() } else { runMain() }
```

```swift
eval(initial, at: 0)
for step in 1 ..< iterations { eval(main, at: step) }
```

**A comment that names a block becomes a function with that name.** A comment that explains a guard becomes a type that makes the guard unnecessary.

## 21. Defaults to unlearn

What a careful programmer, or an agent, writes by reflex, and what is written here.

| Reflex                                              | Here                                                       |
| --------------------------------------------------- | ---------------------------------------------------------- |
| `UserManager`, `DataService`, `ParseHelper`         | The noun of the thing, or the agent noun of the one job.   |
| A `utils` file that collects unrelated functions    | An extension on the type each function is about.           |
| `isValid: Bool` beside the data                     | A type that only exists when valid.                        |
| A `validate()` to call before use                   | A constructor that returns the valid type or the faults.   |
| `try`/`catch` around a call "to be safe"            | Nothing. A fault is a value; a broken guarantee crashes.   |
| `value ?? defaultValue` deep in the code            | The default supplied once at the boundary, or no optional. |
| Optional chaining three levels deep                 | A function that takes the inner type.                      |
| A config object passed everywhere                   | Each function takes the one value it needs.                |
| A function taking the whole state to read one field | The field's type as the parameter.                         |
| An options parameter with five optional fields      | Separate functions, or separate types.                     |
| A base class with overridable hooks                 | Small protocols with default implementations.              |
| An interface with one implementation                | The implementation.                                        |
| A dependency-injection container                    | Arguments.                                                 |
| A singleton                                         | An explicit context.                                       |
| A generic helper extracted from two look-alikes     | The two passages, unless they are one fact.                |
| A loop that pushes into an array                    | `map`, `filter`, `reduce`.                                 |
| A named temporary for every sub-expression          | The expression, written where it is used.                  |
| `else` after `return`                               | The next line.                                             |
| Nested `if`s for the happy path                     | Guards, then the work.                                     |
| A string or an integer standing for a closed set    | The closed set.                                            |
| A string standing for an identity                   | An id type.                                                |
| A bare number standing for a quantity with a unit   | A type for the quantity.                                   |
| A log line to explain a surprising state            | A type in which the state cannot occur.                    |
| A comment explaining what the next lines do         | A function named for it.                                   |
| A unit test for every function                      | Reference scenarios, and unit tests on the foundation.     |
| A mock for every collaborator                       | Pure functions that need none.                             |
| A retry or a fallback path "just in case"           | The failure, reported.                                     |
| A mode flag on the runner                           | A plan per mode.                                           |
| A new field on a base type for one caller           | An extension, or a type on top.                            |
| A version of a type per consumer                    | One type, and derived views.                               |
| Keeping the old function and adding `fooV2`         | Replace it, migrate every caller, delete the old one.      |
| A shim between the old shape and the new            | One shape.                                                 |
| The smallest diff that makes the case pass          | The change the design calls for, all the way through.      |
| Code kept in case it is needed, or commented out    | Deleted. The history keeps it.                             |
| An edge case handled with a flag                    | A noun: a type, a case, a named value.                     |

## 22. Decisions

**Where does this code go?**

1. What form is the data in when this question can first be answered? That names the layer.
2. Which type is the question about? The code is a property or a function on that type.
3. Does it concern one case of a closed set? It is a branch of the switch on that set.
4. Does it need knowledge two types hold? It lives in the higher of the two layers, as an extension.

**Does this need a new type?**

- Two values that must not be mixed: yes.
- A primitive that is normalized before use: yes, and normalize in its constructor.
- A group of values that always travel together across a module boundary: yes.
- A group that stays inside one file: a labelled tuple.
- A set of fields where some are valid only sometimes: a sum type.
- One caller wanting a slightly different shape of an existing type: no. Derive a view.

**Does this need a new layer?**

- Is there a question that a later layer keeps having to ask and check? A layer that settles it once.
- Does one layer handle two forms of the data? Split it.
- Does the proposed layer remove no uncertainty? It is indirection. Do not add it.

**Should this be optional?** Walk the order in section 7. Stop at the first step that works.

**Should this be extracted?** The four questions in section 12.

**Should this be orchestrated?** Only when the sequence is decided by data at run time. Then: plan, steps, executor.

**Should this be tested, and how?**

- Can a reference scenario reach it? Add the scenario.
- Is it a foundation type or a piece of math? Table of pairs.
- Is it a codec? Round trip.
- Could the test fail only if the compiler were broken, or only if someone edited the literal it mirrors? Do not write it.

**Is this name right?**

1. Say what the thing is in one plain word of the problem.
2. If the word is taken by something more central, this thing is the specialization; give it the second word.
3. If it belongs to one type, put it under that type and shorten it.
4. If it is a function, say the call aloud. It should be a sentence.

## 23. Principles this rests on

When two pull apart, the clarity of the passage in front of the reader wins.

| Principle                           | Here                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------- |
| KISS                                | Simple is what composes in more ways, never what has fewer lines or fewer parts.      |
| DRY                                 | One fact, one place. Two passages with one shape and two meanings are not a repeat.   |
| YAGNI                               | No parameter, flag, generic or layer until a second real meaning needs it.            |
| Single responsibility               | One type, one job. One function, one arrow.                                           |
| Separation of concerns              | One module per layer, dependencies one way, no cycles.                                |
| Composition over inheritance        | Values, small protocols and extensions. No class hierarchies.                         |
| Interface segregation               | A capability is a protocol of a few members, and a type adopts the ones it has.       |
| Dependency inversion                | The core declares the protocol it needs and the platform conforms.                    |
| Make illegal states unrepresentable | Sum types; a field exists only in the case it belongs to.                             |
| Parse, don't validate               | Raw input becomes a typed value once, at the boundary. Inside, the type is the proof. |
| Correct by construction             | A value that exists is valid, and nothing checks it afterwards.                       |
| Functional core, imperative shell   | Decisions are pure functions. Effects sit in a thin shell and in executors.           |
| Command–query separation            | A function returns a value or changes state, and its name says which.                 |
| Single source of truth              | Store facts, derive views.                                                            |
| Fail fast                           | A broken guarantee stops the program where it is found.                               |
| Policy and mechanism                | The plan decides and the executor runs.                                               |
| Data dominates                      | With the right data structures, the code that walks them is obvious.                  |
| Small passes                        | Each pass over a tree removes one construct, and none does two things.                |
| Least privilege                     | The narrowest visibility and the smallest input type that work.                       |
| Mechanical sympathy                 | A hot path gets flat contiguous memory, precomputed offsets and no allocation.        |

## 24. Other languages

### TypeScript

Everything above holds. The forms differ.

**The pipeline.** One folder per layer, each with its own types for the shared concepts, each importing only the layers before it.

```ts
export const run = (text: string): Result<Run, Fault[]> =>
  pipe(
    scan(text),
    andThen(parse),
    andThen(resolveWith(context)),
    map(lower),
    map(compile),
    map(execute),
  );
```

Where the project has no `pipe`, the same thing is nested calls or a short sequence of `const` lines, each feeding the next. What matters is that every stage takes the previous stage's type and nothing else.

**A fault and a result.**

```ts
type Fault =
  | { kind: "unknownVariable"; text: string; location: Location }
  | { kind: "unclosedParen"; text: string; location: Location };

type Result<T, F> = { ok: true; value: T } | { ok: false; faults: readonly F[] };

const critical = (fault: Fault): boolean => {
  switch (fault.kind) {
    case "unknownVariable":
    case "unclosedParen":
      return true;
  }
};
```

**A context.**

```ts
type ResolutionContext = {
  readonly id: (name: Name) => Id | undefined;
  readonly range: (name: Name) => Range | undefined;
};

const resolutionContext = (sheet: Sheet): ResolutionContext => {
  const cells = new Map(sheet.cells.map((cell) => [cell.name.canonical, cell.id]));
  return {
    id: (name) => cells.get(name.canonical),
    range: (name) => sheet.ranges.get(name.canonical),
  };
};
```

The maps are closed over and private. Callers see questions.

**A plan and an executor.**

```ts
type Step = { kind: "push"; value: number } | { kind: "load"; offset: number } | { kind: "add" };

const execute = (plan: readonly Step[], store: Store): void => {
  const stack: number[] = [];
  for (const step of plan) {
    switch (step.kind) {
      case "push":
        stack.push(step.value);
        break;
      case "load":
        stack.push(store.at(step.offset));
        break;
      case "add":
        stack.push(stack.pop()! + stack.pop()!);
        break;
    }
  }
};
```

**A closed set with facts.** When the values are needed at run time, the set is an `as const` tuple with its derived union, and a fact is a `Record` keyed by the union, which the compiler requires to be complete:

```ts
const builtins = ["abs", "max", "payment"] as const;
type Builtin = (typeof builtins)[number];

const arity: Record<Builtin, readonly [number, number]> = {
  abs: [1, 1],
  max: [1, 2],
  payment: [4, 4],
};
```

A sum type is a discriminated union, and a fact about its cases is a function in the owning module with an exhaustive `switch`:

```ts
type Equation =
  | { kind: "scalar"; expression: Expression }
  | { kind: "matrix"; dimensions: readonly Id[]; expression: Expression };

const dimensions = (equation: Equation): readonly Id[] => {
  switch (equation.kind) {
    case "scalar":
      return [];
    case "matrix":
      return equation.dimensions;
  }
};
```

- **The module is the parent.** It exports the short name (`Kind`, `Context`). A file where two short names meet imports the module as a namespace: `token.Kind`.
- **A wrapped primitive is a brand**, minted only by its owner's parser: `type Id = number & { readonly brand: unique symbol }`.
- **No labels, so a family shares the verb and the noun follows**: `compileCell`, `compileRange`. Two or more arguments of one type go in an object so the call names them: `rotate(point, { around: center, by: angle })`.
- **A fault result** is `{ ok: true, value } | { ok: false, faults }`. `throw` is for a broken guarantee.
- **Fields are `readonly`.** An extension on a collection is a function in the module that owns the element type.
- **`?:` and `| undefined` follow the absence order.** An early `if (!x) return` is the guard.
- **An expression body** is an arrow function without braces, a chain of `map`/`filter`/`reduce`, a ternary, or a `Record<TheUnion, …>` lookup for a value chosen by a closed set.
- **A context** is a readonly object built once per stage and passed as the last argument.

### Rust

It maps directly: `enum` with data, `match` without a wildcard arm on your own enums, `Result`, `impl` blocks per concern, newtypes for wrapped primitives, expression bodies by default, `unreachable!` naming the broken guarantee.

## 25. Before handing code back

- For a new base type: what is its one job, its one assumption, and what does nobody have to check again?
- Does each new name read as a plain word of the problem, with its parent or module carrying the context?
- Can any value of a new type exist that means nothing?
- Is there a runtime check that a tighter type upstream would remove?
- Is anything optional that a default, an empty collection, a sentinel or a case would state better?
- Does a later layer check something an earlier one already settled, or an earlier layer mention a later one?
- Does an executor hold a rule, or a step hold state or call another step?
- Is a fact about a case written anywhere other than on its type?
- Is anything extracted for its shape that means different things to its callers?
- Does every function take the nearest type that holds what it needs, and return one that other functions take?
- Could this body be one expression?
- Is anything declared inside something else, or indented a third level?
- Is any local read only once?
- Can every new test fail for a reason someone cares about, and has its comparison been seen to fail?
- Does a fault raised here still point at the user's text?
- Does any older version of what this change replaced still exist?
- Does every line added run?
- Did an edge case become a branch that could have been a noun?
