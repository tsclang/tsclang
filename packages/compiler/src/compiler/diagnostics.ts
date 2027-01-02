// TSClang central diagnostic registry.
// Single source of truth for all diagnostic codes (errors + warnings).
//
// Each entry: code → { severity, title, message, help, body }
//   - code:     stable identifier (E0xx ownership, E1xx types, E4xx runtime, W0xx/W8xx warnings)
//   - severity: 'error' | 'warning'
//   - title:    canonical short description (stable, assertable in tests)
//   - message:  instance detail template with {name} placeholders (ICU-compatible, i18n-ready)
//   - help:     optional default help lines (also templates)
//   - body:     long-form explanation for `tsclang explain <CODE>`
//
// Used by:
//   - ctx.errorCode() / ctx.warnCode() → resolve message+help from registry
//   - `tsclang explain <CODE>`         → render body
//   - test engine                      → assert code + title

export type Severity = 'error' | 'warning';

export interface DiagnosticEntry {
  code: string;
  severity: Severity;
  title: string;
  message: string;
  help?: string[];
  body: string;
}

export const DIAGNOSTICS = {
  // ── E0xx: Ownership ──────────────────────────────────────────────────────
  E001: {
    code: 'E001',
    severity: 'error',
    title: 'cannot assign to `const` variable',
    message: `cannot assign to 'const' variable '{name}'`,
    help: ['change `const` to `let` if this variable needs to be mutable'],
    body: `
Variables declared with \`const\` are immutable — they can only be assigned once
at the point of declaration and cannot be reassigned afterwards.

  const x: i32 = 1;
  x = 2;           // error[E001]

Fix: if the variable needs to change, declare it with \`let\`:

  let x: i32 = 1;
  x = 2;           // ok
`,
  },

  E002: {
    code: 'E002',
    severity: 'error',
    title: 'use of moved value',
    message: `use of moved value: "{name}"`,
    help: ['use the new binding instead', 'clone: const b = a.clone()', 'use Ref<T> to borrow instead of move'],
    body: `
TSClang uses ownership semantics: when you assign a struct or string to a new
variable, the value is *moved* — ownership transfers to the new binding. The
original variable is no longer valid and cannot be used.

  const a = new Point(1, 2);
  const b = a;    // 'a' is moved into 'b'
  console.log(a); // error[E002]: a was moved

Fix options:
  1. Use the new binding (b) instead.
  2. Clone the value before moving: \`const b = a.clone();\`
  3. Use \`Ref<T>\` to borrow instead of move.
`,
  },

  E003: {
    code: 'E003',
    severity: 'error',
    title: 'cannot move out of `const` binding',
    message: `cannot move out of "const" binding`,
    help: ['declare the source variable with `let` if you intend to move it'],
    body: `
Moving a value transfers ownership to a new variable. Moving out of a \`const\`
binding is not allowed because it would leave the const variable in an invalid
(partially-moved) state.

  const s: string = "hello";
  const t = s;   // error[E003]: cannot move out of const binding

Fix: declare the source variable with \`let\` if you intend to move it:

  let s: string = "hello";
  const t = s;   // ok — s is now moved
`,
  },

  E004: {
    code: 'E004',
    severity: 'error',
    title: 'cannot move out of `Ref<T>` borrow',
    message: `cannot move out of "Ref<T>" borrow`,
    help: ['clone the value: const p = r.deref().clone()'],
    body: `
A \`Ref<T>\` is a borrowed reference — it does not own the underlying value.
Moving (transferring ownership) out of a borrow is not allowed, because the
original owner must remain intact for the lifetime of the borrow.

  function take(r: Ref<Point>): void {
    const p = r; // error[E004]: cannot move out of Ref<T>
  }

Fix: if you need an owned copy, clone the value:

  const p = r.deref().clone();  // ok
`,
  },

  E005: {
    code: 'E005',
    severity: 'error',
    title: 'implicit fallthrough in switch',
    message: `implicit fallthrough`,
    help: ['each case must end with `break`, `return`, or `continue`'],
    body: `
In TSClang, \`switch\` cases must not fall through to the next case without an
explicit \`break\`, \`return\`, or \`continue\`. Implicit fallthrough is a common
source of bugs in C-style languages and is therefore a compile error here.

  switch (x) {
    case 1:
      doA();    // error[E005]: implicit fallthrough — missing break
    case 2:
      doB();
      break;
  }

Fix: add \`break;\` (or \`return\`) at the end of each case:

  case 1:
    doA();
    break;   // ok
`,
  },

  E006: {
    code: 'E006',
    severity: 'error',
    title: 'use of moved field value',
    message: `use of moved value: '{field}'`,
    help: ['use the new owner instead of the moved field'],
    body: `
When a struct field of an owned type (string, array, or struct) is moved into
a new variable, that field is no longer accessible on the original struct.

  const h = new Header("name");
  const d = h.data;      // h.data is moved
  console.log(h.data);   // error[E006]: h.data was moved

Fix: use \`d\` (the new owner) instead of \`h.data\`, or restructure to avoid
moving the field.
`,
  },

  E007: {
    code: 'E007',
    severity: 'error',
    title: 'cannot move out of field',
    message: `cannot move out of field '{field}'`,
    help: ['borrow it with Ref<T>, clone it with .clone() (implements Clone), or copy explicitly'],
    body: `
A field of an owned type (a user class) lives inside its owner: moving it out
is only sound when the owner's slot is zeroed afterwards, which is possible
for a local \`let\` binding. Everywhere else — \`this\`, a param, a call
argument, a return value — the move would leave the payload aliased between
the new owner and the original owner, whose cleanup still frees it: a
premature release followed by a double release.

  class Outer { inner: Inner; }
  take(this.inner);      // error[E007]: cannot move out of field 'this.inner'
  let b = this.inner;    // error[E007]
  return this.inner;     // error[E007]

Fix: borrow the field with \`Ref<T>\`, clone it (deep copy), or make an
explicit copy through a constructor:

  lookRef(this.inner);                  // borrow — the owner keeps the field
  take(this.inner.clone());             // clone — requires "implements Clone"
  let b = new Inner(this.inner.tag);    // explicit copy — b owns a fresh value
`,
  },

  E009: {
    code: 'E009',
    severity: 'error',
    title: 'cannot move out of array by index',
    message: `cannot move out of array by index`,
    help: ['use .remove(i) to take ownership'],
    body: `
Arrays in TSClang own their elements. Assigning an element to a new variable
by index would move it out of the array, leaving a gap — this is not allowed
for owned types (structs, arrays).

  const arr = [new Point(1, 2)];
  const p = arr[0];   // error[E009]: cannot move out of array

Fix: use \`.remove(i)\` to take ownership — it removes the element and
shifts the rest:

  const p = arr.remove(0);   // ok — p owns the Point
`,
  },

  // ── E1x: Borrow checking ──────────────────────────────────────────────────
  E010: {
    code: 'E010',
    severity: 'error',
    title: 'cannot mutate while borrowed',
    message: `cannot mutate '{name}' while a borrow is active`,
    help: ['wait for the borrow to go out of scope before mutating', 'use Ref<T> instead of Mut<T> if you only need read access'],
    body: `
TSClang's borrow checker prevents mutating a value while it is borrowed,
to avoid dangling references.

  const r = Mut<T>(x);
  x.field = 1;   // error[E010]: x is borrowed by r
  r.release();

Fix: release the borrow before mutating, or restructure to avoid the overlap.
`,
  },

  E011: {
    code: 'E011',
    severity: 'error',
    title: 'cannot access while mutably borrowed',
    message: `cannot access '{name}' while a mutable borrow is active`,
    help: ['wait for the Mut<T> borrow to go out of scope', 'use Ref<T> for shared read access instead of Mut<T>'],
    body: `
While a value is mutably borrowed (Mut<T>), no other access is allowed —
not even a read. This prevents data races.

  const m = Mut<T>(x);
  console.log(x);   // error[E011]: x is mutably borrowed
  m.release();

Fix: release the mutable borrow first, or use Ref<T> for shared access.
`,
  },

  E012: {
    code: 'E012',
    severity: 'error',
    title: 'two simultaneous mutable borrows',
    message: `cannot create two simultaneous mutable borrows of '{name}'`,
    help: ['only one Mut<T> may exist at a time', 'use Ref<T> for shared access if multiple readers are needed'],
    body: `
TSClang follows Rust's aliasing rule: at most one mutable borrow (Mut<T>)
may be active at a time.

  const m1 = Mut<T>(x);
  const m2 = Mut<T>(x);   // error[E012]: x already mutably borrowed

Fix: release the first borrow before creating a second, or use Ref<T>.
`,
  },

  E013: {
    code: 'E013',
    severity: 'error',
    title: 'cannot borrow const as mutable',
    message: `cannot borrow '{name}' as mutable: it is a const binding`,
    help: ['change const to let if mutability is needed', 'use Ref<T> for read-only borrows of const values'],
    body: `
A const binding cannot be mutably borrowed because Mut<T> requires
exclusive write access, which const forbids.

  const x = new Foo();
  const m = Mut<T>(x);   // error[E013]: x is const

Fix: declare x as \`let\` if you need a mutable borrow, or use Ref<T>.
`,
  },

  E014: {
    code: 'E014',
    severity: 'error',
    title: 'mutual borrow exclusion violated',
    // #456: rule 2 is symmetric — the message must not hardcode a direction
    // (a Ref over a live Mut rejects the same way as a Mut over a live Ref).
    message: `cannot borrow '{name}' — a Mut<T> and a Ref<T> cannot be active on it at the same time`,
    help: ['release the active borrow before creating the opposite kind', 'use Ref<T> if you only need read access'],
    body: `
A Mut<T> and a Ref<T> on the same value cannot be active at the same time
(readers would see torn data written through the Mut). Rule 2 holds in both
orders:

  const r = Ref<T>(x);
  const m = Mut<T>(x);   // error[E014]: x is immutably borrowed

  const m2 = Mut<T>(x);
  const r2 = Ref<T>(x);  // error[E014]: x is mutably borrowed

Fix: release the active borrow first, or use Ref<T> for both borrows.
`,
  },

  E015: {
    code: 'E015',
    severity: 'error',
    title: 'incompatible borrow conversion',
    message: `{detail}`,
    help: ['check the expected parameter type vs the argument type', 'see the ownership and borrowing section of the docs'],
    body: `
The borrow types Ref<T>, Mut<T>, and Arc<T> are not freely convertible.
The compiler rejects conversions that would violate borrow rules:

  - Ref<T> cannot become Mut<T> (immutable → mutable)
  - Mut<T> cannot become Arc<T> (exclusive → shared)
  - Ref<T> cannot become Arc<T> (incompatible reference kinds)
  - Arc<T> cannot be mutably borrowed (no exclusive access)

Fix: use the borrow type expected by the function signature, or restructure.
`,
  },

  E016: {
    code: 'E016',
    severity: 'error',
    title: 'cannot move a borrow into an owned slot',
    message: `cannot move {borrow_type} '{name}' into an owned slot`,
    help: ['pass an owned value instead of a borrow', 'clone the value: const owned = borrowed.clone()', 'return the borrow as-is if the caller expects a reference'],
    body: `
Borrow types (Ref<T>, Mut<T>, Arc<T>) are non-owning references and cannot
be moved into an owned slot — as a call argument, a return value, a class
field store, or an array element store. That would emit the pointer itself
where C wants a value, and would consume the borrow.

  function take(p: Point) { ... }
  const r = Ref<T>(p);
  take(r);   // error[E016]: cannot move Ref<T> into an owned slot

  function dup(r: Ref<Point>): Point { return r; }   // same error
  h.point = r;                                       // same error
  xs.push(r);                                        // same error

Fix: pass the owned value directly, or clone the borrow.
`,
  },

  E017: {
    code: 'E017',
    severity: 'error',
    title: 'cannot return reference to local',
    message: `cannot return {detail} from function`,
    help: ['return an owned value instead of a reference', 'take the data as a parameter if the caller owns it'],
    body: `
A function cannot return a reference (Ref<T> or Mut<T>) to a local variable
or array element — the local is destroyed when the function returns,
leaving a dangling reference.

  function f(): Ref<T> {
    const x = new Foo();
    return Ref<T>(x);   // error[E017]: x does not outlive f
  }

Fix: return an owned value, or accept the data as a parameter.
`,
  },

  E018: {
    code: 'E018',
    severity: 'error',
    title: 'cannot borrow a class field',
    message: `cannot borrow a class field; pass the entire object as {type}<T> instead`,
    help: ['borrow the whole object, then access the field through the borrow'],
    body: `
TSClang does not allow borrowing individual struct fields — only the
whole object can be borrowed. This simplifies the borrow checker.

  const h = new Header("name");
  const r = Ref<T>(h.data);   // error[E018]

Fix: borrow the entire object:

  const r = Ref<T>(h);   // ok — access h.data through r
`,
  },

  E019: {
    code: 'E019',
    severity: 'error',
    title: 'cannot hold borrow across await',
    message: `{name} cannot live across 'await'; use '.clone()' to make an owned copy`,
    help: ['clone the value before the await to create an owned copy', 'restructure to release the borrow before awaiting'],
    body: `
Borrows (Ref<T>, Mut<T>) cannot be held across an \`await\` point — the
borrowed value may change or be destroyed while the async task is
suspended, causing a dangling reference.

  const r = Ref<T>(x);
  await something();   // error[E019]: r is still alive
  r.release();

Fix: clone the value before awaiting, or release the borrow first.
`,
  },

  E020: {
    code: 'E020',
    severity: 'error',
    title: 'invalid closure capture',
    message: `invalid closure capture: {detail}`,
    help: ['see the closures section of the docs for capture rules'],
    body: `
Closures in TSClang can capture variables by value or by reference, but
there are restrictions:

  - Explicit captures [var] need a type annotation: Ref<T> or Mut<T>
  - Escaping closures (returned or stored) cannot capture by reference
    — the captured stack frame would be destroyed

Fix: use a value capture, or wrap the captured data in Arc<T> for
shared ownership.
`,
  },

  E021: {
    code: 'E021',
    severity: 'error',
    title: 'invalid spawn capture',
    message: `invalid spawn capture: {detail}`,
    help: ['use Arc<T> for shared ownership across threads', 'use Atomic<T> for primitive types'],
    body: `
Spawn blocks (threads/async tasks) have stricter capture rules because
captured values may outlive the current stack frame:

  - Ref<T> cannot be captured (not Send)
  - Owned values must be wrapped in Arc<T> for shared ownership
  - Mutable variables cannot be captured by reference — use Arc<T> or Atomic<T>

Fix: wrap the value in Arc<T>, or use Atomic<T> for primitives.
`,
  },

  E022: {
    code: 'E022',
    severity: 'error',
    title: 'cannot dereference Weak<T>',
    message: `cannot dereference '{name}' (Weak<T>); use '{name}.upgrade()' and check for null`,
    help: ['call .upgrade() which returns a nullable Arc<T>'],
    body: `
Weak<T> is a non-owning weak reference that does not keep the value alive.
It cannot be dereferenced directly — the value may have been freed.

  const w = Weak<T>(arc);
  w.field;   // error[E022]: cannot dereference Weak<T>

Fix: call .upgrade(), which returns Arc<T> or null:

  const arc = w.upgrade();
  if (arc) { arc.field; }   // ok
`,
  },

  E023: {
    code: 'E023',
    severity: 'error',
    title: 'cannot cast ownership types',
    message: `cannot use 'as' for ownership types`,
    help: ['use the appropriate constructor: Ref<T>(x), Mut<T>(x), or Arc<T>(x)'],
    body: `
The \`as\` cast operator cannot convert between ownership types (T, Ref<T>,
Mut<T>, Arc<T>). These have different memory layouts and semantics.

  const r = Ref<T>(x);
  const a = r as Arc<T>;   // error[E023]

Fix: use the appropriate constructor for the target type.
`,
  },

  E024: {
    code: 'E024',
    severity: 'error',
    title: 'cannot pass const as Mut<Interface>',
    message: `cannot pass const variable '{name}' as Mut<{iface}>`,
    help: ['change const to let if the variable needs to be mutable', 'pass a mutable binding instead'],
    body: `
A const variable cannot be passed where Mut<Interface> is expected —
Mut<T> requires exclusive mutable access, which const forbids.

  const x = new Foo();
  takesMut(x);   // error[E024]: x is const, Mut<FooIFace> expected

Fix: declare x as \`let\`, or pass a mutable binding.
`,
  },

  E025: {
    code: 'E025',
    severity: 'error',
    title: 'class does not implement Clone',
    message: `{name} does not implement Clone`,
    help: ['add "implements Clone" to the class — the compiler derives a deep clone() automatically', 'a hand-written clone() method counts as implementing Clone'],
    body: `
Deep copy is explicit opt-in in TSClang: \`structuredClone(x)\` and \`x.clone()\`
require the class to implement the \`Clone\` interface. The compiler then
derives a \`X_clone\` that copies the value and retains/re-clones every owned
field (strings, nested owned classes, arrays), so both the source and the
clone own their payloads.

  class Inner { tag: string; }
  let a = new Inner("bolt");
  let b = structuredClone(a);   // error[E025]: Inner does not implement Clone

Fix: opt in explicitly —

  class Inner implements Clone { tag: string; }
  let b = structuredClone(a);   // ok — derived deep clone

A hand-written \`clone()\` method wins over the derived one. Cloneability is
viral: an owning field of a class that does not implement Clone makes the
outer class non-cloneable too (the error names the inner class).
`,
  },

  // ── E1xx: Type errors ──────────────────────────────────────────────────────
  E100: {
    code: 'E100',
    severity: 'error',
    title: 'type conversion error',
    message: `{detail}`,
    help: ['use an explicit cast: value as TargetType', 'check that the types are compatible'],
    body: `
TSClang does not allow implicit type conversions that could lose data or
change semantics. Use an explicit cast (\`as\`) when you intentionally
convert between types.

  let x: i32 = 10;
  let y: u32 = x;          // error[E100]: cannot implicitly convert i32 to u32
  let y: u32 = x as u32;   // ok

Common cases: signed/unsigned mismatch, float-to-integer assignment,
mixing i32 and u32 in arithmetic.
`,
  },

  E101: {
    code: 'E101',
    severity: 'error',
    title: 'literal overflow',
    message: `{detail}`,
    help: ['use a wider type', 'check the value range for the target type'],
    body: `
A numeric literal exceeds the representable range of its target type.

  const x: u8 = 300;   // error[E101]: 300 overflows u8 (0..255)

Fix: use a wider type, or adjust the value to fit.
`,
  },

  E102: {
    code: 'E102',
    severity: 'error',
    title: 'invalid char/u8 literal',
    message: `{detail}`,
    help: ['use double quotes for multi-byte strings', 'use a single ASCII character for char/u8'],
    body: `
Single-quoted literals in TSC are strings (like TypeScript), not chars.
A \`char\` or \`u8\` must be a single ASCII character or escape sequence.

  const c: char = 'ab';     // error[E102]: multi-character string
  const c: char = 'a';      // ok
  const s: string = 'ab';   // ok — string
`,
  },

  E103: {
    code: 'E103',
    severity: 'error',
    title: 'invalid instanceof',
    message: `{detail}`,
    help: ['use an interface name on the right-hand side of instanceof'],
    body: `
\`instanceof\` checks whether a value implements an interface. The
right-hand side must be an interface type name.

  if (x instanceof Shape) { ... }   // ok
  if (x instanceof 42) { ... }      // error[E103]
`,
  },

  E104: {
    code: 'E104',
    severity: 'error',
    title: 'invalid cast',
    message: `{detail}`,
    help: ['use the appropriate conversion method', 'see the type conversion docs'],
    body: `
The \`as\` operator cannot perform this conversion. Some types require
an explicit method call instead.

  const s = num as string;       // error[E104]: use .toString()
  const s = num.toString();      // ok
`,
  },

  E105: {
    code: 'E105',
    severity: 'error',
    title: 'type narrowing error',
    message: `{detail}`,
    help: ['use "as Array<T>" or "as ClassName" to narrow the type first'],
    body: `
After a \`typeof\` check, the variable has type \`unknown\` and must be
narrowed with an \`as\` cast before accessing properties or indexing.

  if (typeof x === "array") {
    x.length;                  // error[E105]: x is still unknown
    (x as Array<i32>).length;  // ok
  }
`,
  },

  E106: {
    code: 'E106',
    severity: 'error',
    title: 'invalid type usage',
    message: `{detail}`,
    help: ['check the type system rules in the docs'],
    body: `
Certain types have restrictions on where they can appear:

  - \`never\` cannot be used as a variable or field type
  - \`void\` can only be a return type
  - \`Ref<T>\` / \`Mut<T>\` / \`Arc<T>\` cannot be stored in class fields
  - \`any\` is only allowed in declare/unsafe context

Fix: use the appropriate type for the context.
`,
  },

  E107: {
    code: 'E107',
    severity: 'error',
    title: 'recursive type by value',
    message: `type '{name}' recursively references itself by value; use Ref<{name}> or a pointer`,
    help: ['use Ref<T> or a pointer for recursive types'],
    body: `
A type cannot contain itself by value — that would have infinite size.
Use a reference type (Ref<T>) or a pointer for recursive references.

  type Node { next: Node }       // error[E107]: infinite size
  type Node { next: Ref<Node> }  // ok — pointer-sized
`,
  },

  E108: {
    code: 'E108',
    severity: 'error',
    title: 'member does not exist',
    message: `{detail}`,
    help: ['check the type definition for available members'],
    body: `
The referenced field or method does not exist on the specified type.
Check the type definition and spelling.
`,
  },

  E109: {
    code: 'E109',
    severity: 'error',
    title: 'type composition error',
    message: `{detail}`,
    help: ['see the type system docs for Record, keyof, and ReturnType rules'],
    body: `
Errors with type-level utilities: Record, keyof, ReturnType, and
string literal unions.

Fix: follow the constraints for each utility as described in the docs.
`,
  },

  E110: {
    code: 'E110',
    severity: 'error',
    title: 'non-exhaustive match',
    message: `non-exhaustive match on '{name}': missing cases {missing}`,
    help: ['add cases for all missing variants', 'add a default case'],
    body: `
When matching a closed domain (enum variants, bool literals), all cases
must be handled (or a default case must be provided).

  enum Color { Red, Green, Blue }
  match (c) {
    case Color.Red: ...
    // error[E110]: missing Green, Blue
  }

  match (flag) {
    true => ...
    // error[E110]: missing 'false'
  }

Fix: add the missing cases, or add a \`default\` branch.
`,
  },

  E111: {
    code: 'E111',
    severity: 'error',
    title: 'catch clause requires explicit error type',
    message: `catch clause requires explicit error type`,
    help: ['specify the error type: catch (e: MyError)'],
    body: `
TSClang requires catch clauses to declare the error type explicitly,
unlike TypeScript which infers \`any\` or \`unknown\`.

  try { ... }
  catch (e) { ... }               // error[E111]
  catch (e: MyError) { ... }      // ok
`,
  },

  E112: {
    code: 'E112',
    severity: 'error',
    title: 'await on non-Promise',
    message: `{detail}`,
    help: ['ensure the expression is a Promise<T>'],
    body: `
\`await\` can only be applied to \`Promise<T>\` values.

  const x = await 42;   // error[E112]: 42 is not a Promise
`,
  },

  E113: {
    code: 'E113',
    severity: 'error',
    title: 'array/tuple size mismatch',
    message: `{detail}`,
    help: ['adjust the number of elements to match the declared size'],
    body: `
A fixed-size array or tuple literal must have exactly the declared
number of elements.
`,
  },

  E114: {
    code: 'E114',
    severity: 'error',
    title: 'invalid enum value',
    message: `"{value}" is not a valid value for type {type}`,
    help: ['check the enum definition for valid values'],
    body: `
A string literal assigned to an enum type must be one of the enum's
defined values.

  type Direction = "north" | "south" | "east" | "west";
  const d: Direction = "up";   // error[E114]
`,
  },

  E115: {
    code: 'E115',
    severity: 'error',
    title: 'mixed enum values',
    message: `mixed string and number values in enum "{name}" are not allowed`,
    help: ['use all-string or all-number values in an enum'],
    body: `
An enum must have either all string values or all number values —
mixing is not allowed.
`,
  },

  E116: {
    code: 'E116',
    severity: 'error',
    title: 'null assignment to non-nullable',
    message: `cannot assign null to non-nullable type`,
    help: ['declare the type as nullable: T | null', 'remove the null assignment'],
    body: `
A non-nullable type cannot be assigned null.

  let x: Point = null;   // error[E116]
  let x: Point | null = null;   // ok
`,
  },

  E117: {
    code: 'E117',
    severity: 'error',
    title: 'function with return type "never" must not return',
    message: `function with return type "never" must not return`,
    help: ['remove the return statement', 'change the return type if the function can return'],
    body: `
A function declared as returning \`never\` must not contain a \`return\`
statement — \`never\` means the function never completes normally.
`,
  },

  E118: {
    code: 'E118',
    severity: 'error',
    title: 'missing interface implementation',
    message: `{detail}`,
    help: ['implement all methods required by the interface'],
    body: `
A class that declares \`implements\` must provide all methods required
by the interface.
`,
  },

  E119: {
    code: 'E119',
    severity: 'error',
    title: 'ambiguous overload',
    message: `{detail}`,
    help: ['make overload signatures unambiguous', 'remove duplicate signatures'],
    body: `
Two overloads match the call arguments equally well, and the compiler
cannot choose between them. Make the signatures more specific.
`,
  },

  E120: {
    code: 'E120',
    severity: 'error',
    title: 'type error',
    message: `{detail}`,
    help: ['see the compiler error message for details', 'check the type system documentation'],
    body: `
A type-system error that doesn't fit a more specific category. The
message provides the specific details.
`,
  },

  // ── E12x: Pre-codegen semantic checks (semantics.ts) ────────────────────────
  E121: {
    code: 'E121',
    severity: 'error',
    title: 'unknown type name',
    message: `unknown type name '{name}'`,
    help: ['check the spelling of the type', 'declare or import the type before use'],
    body: `
A type annotation references a name that is not a builtin type, a wrapper
(Arc/Ref/Mut/Array/Map/…), a type parameter, or a type declared in this
file (class, interface, enum, type alias) or imported from another module.

  let x: NotAType = 5;   // error[E121]

Previously this leaked to the C compiler as an opaque identifier; it is now
rejected before code generation.
`,
  },

  E122: {
    code: 'E122',
    severity: 'error',
    title: 'undeclared identifier',
    message: `undeclared identifier '{name}'`,
    help: ['declare the variable before use', 'check the spelling of the name', 'import it from the module that exports it'],
    body: `
An identifier is used that is not declared in any visible scope: not a
local variable, parameter, function, class, enum, import, or language
builtin (console, Math, parseInt, …). Using a \`let\`/\`const\` variable
before its declaration in the same execution context is also rejected
(temporal dead zone).

  console.log(undeclaredVar);   // error[E122]
  let y: i32 = z;               // error[E122]
`,
  },

  E123: {
    code: 'E123',
    severity: 'error',
    title: 'duplicate declaration',
    message: `'{name}' is already declared in this scope`,
    help: ['rename one of the declarations', 'to shadow, declare inside a nested scope'],
    body: `
Two bindings with the same name are declared in the same scope. TSClang
follows TypeScript here: redeclaration is only allowed for overload
signatures (bodyless \`function\` declarations plus one implementation) and
interface merging. Two full implementations of the same function, or a
variable colliding with a class/enum/function, is an error.

  let a: i32 = 1;
  let a: i32 = 2;        // error[E123]
`,
  },

  E124: {
    code: 'E124',
    severity: 'error',
    title: 'type mismatch in initializer',
    message: `cannot initialize {name}: {type} with a {literal} literal`,
    help: ['the literal must match the declared type', 'use a cast (`x as T`) for an explicit conversion'],
    body: `
A variable or field is initialized with a literal whose kind does not match
the declared primitive type: a number assigned to boolean/string, a boolean
or string assigned to a number type, a float literal (contains \`.\` or an
exponent) assigned to an integer type, or a char initialized outside the
0–255 range or with a multi-character string.

  let b: boolean = 1;       // error[E124]
  let u: u32 = 2.0;         // error[E124]
  let c: char = "ab";       // error[E124]

Range checks for integer targets (e.g. \`i8 = 256\`) are reported separately
as E101 at the same phase.
`,
  },

  E125: {
    code: 'E125',
    severity: 'error',
    title: 'mixed-type equality',
    message: `cannot compare {left} and {right}: '{op}' has no type coercion`,
    help: ['convert both sides to the same type first (e.g. n.toString() == s)', `'===' never coerces mixed types — use '==' for JS Abstract Equality coercion`],
    body: `
Equality operands must belong to the same scalar category — number (incl.
enums and char), boolean or string. '\`===\`' / '\`!==\`' never coerce a category
mix (TypeScript rejects it as TS2367 too — the runtime answer would always be
false). '\`==\`' / '\`!=\`' coerce implicitly like ECMAScript Abstract Equality with
a warning (W012), unless the strict rule \`no-mixed-eq\` is enabled, which makes
every mixed comparison a hard error. Decimal fixed-point types (d8–d64) never
coerce implicitly.

  let a = 1;
  let s = "1";
  a === s;             // error[E125]
  a == s;              // warning[W012] — coerces to true (JS semantics)
  a.toString() == s;   // ok — explicit conversion
`,
  },

  E126: {
    code: 'E126',
    severity: 'error',
    title: 'equality on non-scalar operands',
    message: `cannot compare {left} and {right} with '{op}': no value equality for these types`,
    help: ['compare arrays element-by-element (a.length == b.length && a[0] == b[0] && …)', 'a scalar can never equal an array or an object instance', 'for object identity compare the same-type references directly'],
    body: `
Equality is only defined for scalars and same-type values. TSClang arrays are
values with element-wise content equality, but it is only generated when both
sides are arrays of the same primitive/string element type. Everything else
involving arrays or class instances is rejected:

  1 == arr;            // error[E126] — scalar vs array
  "x" == obj;          // error[E126] — scalar vs object instance
  arrI32 == arrString; // error[E126] — different element types
  nested == nested;    // error[E126] — nested arrays (future: explicit deepEq)
  arrP == arrQ;        // error[E126] — arrays of class references (deep equality of object graphs)

Class-to-class comparison of the same type stays legal (reference identity,
like TypeScript).
`,
  },

  E127: {
    code: 'E127',
    severity: 'error',
    title: 'comparison with null on non-nullable type',
    message: `cannot compare {type} and null with '{op}': {type} can never be null — the result is always {result}`,
    help: ['if null is possible, declare the type optional: T | null', 'drop the check — this value is never null'],
    body: `
Value types in TSClang (numbers, boolean, string, enums, Array, Map, Set and
plain class instances) are never null — comparing one with null is a constant
(false for '==' / '===', true for '!=' / '!==') and used to emit invalid C.
Pointer-like types (Arc, Weak, optionals) keep the usual null check:

  let s = "a";
  s == null;              // error[E127] — a string value is never null
  let o: i32 | null = null;
  o == null;              // ok — optional null check (has_value)
  let w: Weak<Box> = a;
  w != null;              // ok — pointer check
`,
  },

  E128: {
    code: 'E128',
    severity: 'error',
    title: 'Ref/Mut applied to a standalone primitive',
    message: `Ref/Mut cannot be applied to primitive '{type}' — primitives are copied`,
    help: [
      'pass or capture the value directly — primitives are copied, no borrow is needed',
      'to borrow memory inside a complex type, target its slot: Ref<i32> = arr[0], Ref<T> = obj.field',
    ],
    body: `
Ref<T>/Mut<T> borrow memory owned by a complex value (a class instance, an
array slot). A standalone primitive (number, i32, f64, boolean, char, d8–d64,
bigint) lives in its own storage and is copied on every assignment and
parameter pass — a borrow of one is meaningless and used to compile into the
address of a soon-dead copy. Rejected in three positions: parameters, local
annotations initialized from an identifier, explicit closure captures.

  function show(x: Ref<number>): void { … }   // error[E128]
  let v: i32 = 1;
  const r: Ref<i32> = v;                      // error[E128]
  const f = [a: Mut<number>]: number => a;    // error[E128]

Borrowing a slot INSIDE a complex type stays legal:

  const r: Ref<i32> = arr[0];                 // ok — array slot
  const u: Ref<User> = users[0];              // ok — class instance
  const f = [c: Mut<Counter>](): void => …;   // ok — complex capture
`,
  },

  E129: {
    code: 'E129',
    severity: 'error',
    title: 'Class field value cycle',
    message: `value cycle through class fields: {cycle}; a by-value field cannot recurse`,
    help: [
      'mark the class @heap — the field becomes a pointer (X*) and cycles are fine',
      'or break the cycle with a pointer form: Ref<T>, Arc<T>, Weak<T>, or a collection (T[])',
    ],
    body: `
A field held by value embeds its storage inside the owner — a plain class
field, and a nullable one too (\`X | null\` wraps into the opt_ value struct).
A cycle of such fields (\`class A { b: B }  class B { a: A }\`, or a self
reference \`class Node { next: Node | null }\`) would need infinite storage:
the compiler used to emit it silently, producing an opt_ typedef over an
incomplete struct — uncompilable C with no diagnostic (#355 item 8).

  class Node { next: Node | null; }         // error[E129] — value cycle

Route the back edge through a pointer instead:

  @heap class Node { next: Node | null; }   // ok — Node* field
  class Node { next: Node[]; }              // ok — collection
`,
  },

  E130: {
    code: 'E130',
    severity: 'error',
    title: 'Unknown class member',
    message: `class '{type}' has no member '{name}'`,
    help: [
      `declare the field '{name}' on class '{type}', or fix the typo`,
    ],
    body: `
A member access or member assignment on a value whose class is statically
known must name a declared member of that class (own fields, inherited
Error/throws fields, the discriminated-union tag, or a method). The compiler
used to emit the access silently, producing uncompilable C ("no member named
...") with no diagnostic (#359 item 3).

  class Node { value: i32; }
  const a = new Node();
  a.next = a;               // error[E130] — Node has no field 'next'
  console.log(a.nex);       // error[E130] — typo, did you mean 'value'?

Applies to plain classes, @heap classes (pointer or value side), nullable
assertion chains, and assignments alike. Nullable class fields as pointers
(E129's full solution) is tracked separately in #359 item 1.
`,
  },

  // ── E2xx: Strict-mode rules ──────────────────────────────────────────────────
  E200: {
    code: 'E200',
    severity: 'error',
    title: 'closures forbidden (no-closures)',
    message: `closures are forbidden in strict mode (no-closures); use named functions or inline the logic`,
    help: ['define a named function instead of an arrow/lambda', 'remove the closure and inline the logic'],
    body: `
When the \`no-closures\` strict rule is active, arrow functions and
closures are forbidden because they require heap allocation.

Fix: replace the closure with a named function, or inline the logic.
`,
  },

  E201: {
    code: 'E201',
    severity: 'error',
    title: 'i64/u64 printing forbidden (no-i64-print)',
    message: `i64/u64 values cannot be printed (no-i64-print)`,
    help: ['cast to i32 for printing: value as i32', 'use a custom formatter'],
    body: `
When the \`no-i64-print\` strict rule is active, printing i64/u64 values
is forbidden because many embedded platforms lack 64-bit printf support.

Fix: cast to i32 for printing (if the value fits), or use a custom
formatter.
`,
  },

  E202: {
    code: 'E202',
    severity: 'error',
    title: 'Array.sort() with comparator forbidden (no-sort)',
    message: `Array.sort() with comparator is forbidden in strict mode (no-sort)`,
    help: ['use a named sort function', 'implement the sort manually'],
    body: `
When the \`no-sort\` strict rule is active, \`Array.sort()\` with a
comparator callback is forbidden because it requires dynamic dispatch
and heap allocation for the closure.

Fix: use a named sort function or implement the sort manually.
`,
  },

  E203: {
    code: 'E203',
    severity: 'error',
    title: 'unguarded integer arithmetic (safe-math)',
    message: `{detail}`,
    help: ['wrap in try/catch to handle overflow', 'declare the function as throws MathError'],
    body: `
When safe-math mode is active, integer arithmetic that could overflow
must be wrapped in a try/catch block or the function must declare
\`throws MathError\`.

  try {
    let z = x + y;
  } catch (e) { /* handle overflow */ }
`,
  },

  E204: {
    code: 'E204',
    severity: 'error',
    title: 'lossy cast forbidden (no-lossy-cast)',
    message: `lossy cast from {from} to {to} is forbidden (no-lossy-cast)`,
    help: ["remove 'no-lossy-cast' from strict rules", 'use a safe widening path'],
    body: `
When the \`no-lossy-cast\` strict rule is active, type conversions that
could lose data (e.g. i32 → i8, f64 → i32) are forbidden.

Fix: use a safe widening path, or remove the strict rule if lossy
casts are intentional.
`,
  },

  E205: {
    code: 'E205',
    severity: 'error',
    title: 'threads forbidden (no-threads)',
    message: `threads are forbidden in strict mode (no-threads)`,
    help: ['remove the no-threads strict rule', 'use a single-threaded alternative'],
    body: `
When the \`no-threads\` strict rule is active, \`spawn\` blocks and
thread creation are forbidden.

Fix: use a single-threaded alternative, or remove the strict rule.
`,
  },

  E206: {
    code: 'E206',
    severity: 'error',
    title: 'dynamic allocation forbidden (no-dynamic-alloc)',
    message: `dynamic allocation is forbidden in strict mode (no-dynamic-alloc); {detail}`,
    help: ['use a fixed-size buffer or compile-time constant', 'remove the no-dynamic-alloc strict rule'],
    body: `
When the \`no-dynamic-alloc\` strict rule is active, heap allocation
(new Map, new Array, new Set, etc.) is forbidden.

Fix: use fixed-size data structures or compile-time constants.
`,
  },

  E207: {
    code: 'E207',
    severity: 'error',
    title: 'native C blocks forbidden (no-native)',
    message: `native C blocks are forbidden in strict mode (no-native)`,
    help: ['use TSClang constructs instead of inline C', 'remove the no-native strict rule'],
    body: `
When the \`no-native\` strict rule is active, inline C blocks
(\`native { ... }\`\u200b) are forbidden.

Fix: use TSClang language constructs, or remove the strict rule.
`,
  },

  E208: {
    code: 'E208',
    severity: 'error',
    title: 'unsafe blocks forbidden (no-unsafe)',
    message: `unsafe blocks are forbidden in strict mode (no-unsafe)`,
    help: ['use safe TSClang constructs', 'remove the no-unsafe strict rule'],
    body: `
When the \`no-unsafe\` strict rule is active, \`unsafe { ... }\` blocks
are forbidden.

Fix: use safe TSClang constructs, or remove the strict rule.
`,
  },

  E209: {
    code: 'E209',
    severity: 'error',
    title: 'recursion forbidden (no-recursion)',
    message: `{detail}`,
    help: ['refactor to an iterative solution', 'remove the no-recursion strict rule'],
    body: `
When the \`no-recursion\` strict rule is active, direct and mutual
recursion are forbidden because they make stack usage unbounded.

Fix: refactor to an iterative solution, or remove the strict rule.
`,
  },

  E210: {
    code: 'E210',
    severity: 'error',
    title: 'interfaces with methods forbidden (no-interfaces)',
    message: `interfaces with methods are forbidden in strict mode (no-interfaces)`,
    help: ['use a struct type instead', 'remove the no-interfaces strict rule'],
    body: `
When the \`no-interfaces\` strict rule is active, interfaces that
declare methods are forbidden because they require vtable dispatch.

Fix: use a struct type, or remove the strict rule.
`,
  },

  E211: {
    code: 'E211',
    severity: 'error',
    title: 'any/unknown forbidden (no-any)',
    message: `"{name}" is forbidden in strict mode (no-any); use a concrete type`,
    help: ['use a concrete type instead of any/unknown', 'remove the no-any strict rule'],
    body: `
When the \`no-any\` strict rule is active, \`any\` and \`unknown\` types
are forbidden because they bypass the type system.

Fix: use a concrete type, or remove the strict rule.
`,
  },

  // ── E3xx: Platform / target restrictions ────────────────────────────────────
  E300: {
    code: 'E300',
    severity: 'error',
    title: 'feature not available on target',
    message: `{detail}`,
    help: ['check the target platform documentation for available features', 'use a target-appropriate alternative'],
    body: `
The compiler targets a specific platform (desktop, embedded, wasm, etc.).
Some features are only available on certain platforms.

Common cases: stdlib imports, process.env, console.trace, SecureRandom,
groupBy, etc.

Fix: use a platform-appropriate alternative, or change the target.
`,
  },

  E301: {
    code: 'E301',
    severity: 'error',
    title: 'allocator restriction',
    message: `{detail}`,
    help: ['provide a capacity argument for static allocation', 'switch to a heap allocator if dynamic allocation is needed'],
    body: `
The allocator strategy (static, heap, pool) determines what allocation
patterns are allowed.

  - Static allocator: Map/Array need a capacity argument; Arc requires heap.
  - @heap classes require a heap allocator.
  - Global functions must be @static when allocator is "static".

Fix: provide the required argument, or switch allocator strategy.
`,
  },

  E302: {
    code: 'E302',
    severity: 'error',
    title: 'FPU required',
    message: `{detail}`,
    help: ['use fixed-point decimal types (d8, d16, d32) instead of float', 'enable FPU if the platform supports it'],
    body: `
Floating-point operations require a hardware FPU (floating-point unit).
Some embedded platforms (e.g. AVR) do not have an FPU.

  let x: f32 = 1.5;   // error[E302]: f32 requires FPU

Fix: use decimal types (d8, d16, d32, d64) for fractional values,
or enable FPU if the platform supports it.
`,
  },

  E303: {
    code: 'E303',
    severity: 'error',
    title: 'async not supported',
    message: `{detail}`,
    help: ['use synchronous code', 'enable async support in the target configuration'],
    body: `
Async/await requires platform support for state machines or coroutines.
Some targets (e.g. wasm without asyncify, embedded with async: "none")
do not support async functions.

Fix: use synchronous code, or configure the target to support async.
`,
  },

  E304: {
    code: 'E304',
    severity: 'error',
    title: 'embedded platform limitation',
    message: `{detail}`,
    help: ['use an embedded-compatible alternative', 'target a non-embedded platform if the feature is required'],
    body: `
Embedded platforms have stricter constraints than desktop:
  - std/embedded requires an embedded target
  - Unknown inline buffer is limited to 3 words
  - Error stack traces may not be available

Fix: use an embedded-compatible approach, or target a different platform.
`,
  },

  E305: {
    code: 'E305',
    severity: 'error',
    title: 'resource limit exceeded',
    message: `{detail}`,
    help: ['reduce the data size or number of locals', 'increase the resource limit in the target configuration'],
    body: `
The program exceeds a platform resource limit:
  - BSS (static data) exceeds ram_size
  - Worst-case stack depth exceeds stack_size

Fix: reduce data sizes, or increase the limit in the target configuration.
`,
  },

  E306: {
    code: 'E306',
    severity: 'error',
    title: 'type not Send',
    message: `type '{name}' is not Send — cannot be safely shared across threads; use Arc<T> or Atomic<T>`,
    help: ['wrap the value in Arc<T> for shared ownership', 'use Atomic<T> for primitive types'],
    body: `
Types passed across thread boundaries must be \`Send\` — meaning they
contain no shared mutable state. Types with internal pointers or
non-thread-safe internals are not Send.

Fix: wrap the value in Arc<T>, or use Atomic<T> for primitives.
`,
  },

  E307: {
    code: 'E307',
    severity: 'error',
    title: 'recursive async not supported',
    message: `{detail}`,
    help: ['rewrite the recursion iteratively', 'use an explicit stack (@stack) or a worklist of state machines'],
    body: `
An async function that (directly or mutually) awaits itself needs a
heap-allocated state machine, which is not implemented yet. Until it is,
recursive async is rejected at compile time.

  async function recurse(n: i32): Promise<void> {
    if (n > 0) await recurse(n - 1);   // error[E307]
  }

Fix: rewrite iteratively, or keep a worklist of state structs and poll
them in a loop.
`,
  },

  // ── E4xx: Misc compiler errors ──────────────────────────────────────────────
  E400: {
    code: 'E400',
    severity: 'error',
    title: 'naming convention error',
    message: `{detail}`,
    help: ['use PascalCase (uppercase first letter) for type/class/interface/enum names'],
    body: `
TSClang enforces naming conventions for clarity:
  - Classes, interfaces, type aliases, enums: PascalCase
  - Type names must not use reserved prefixes

Fix: rename to follow the convention.
`,
  },

  E412: {
    code: 'E412',
    severity: 'error',
    title: 'class/decorator validation error',
    message: `{detail}`,
    help: ['check the class/decorator rules in the docs'],
    body: `
Validation errors for class declarations, decorators, and structural
constraints (e.g. @pool capacity, @heap/@struct conflicts, duplicate
members, readonly fields, @packed/@align, etc.).

Fix: follow the specific constraint described in the error message.
`,
  },

  E413: {
    code: 'E413',
    severity: 'error',
    title: 'assignment restriction',
    message: `{detail}`,
    help: ['check the assignment rules in the docs'],
    body: `
Certain assignments are restricted: readonly fields, array length/capacity
(must use resize/reallocate), and readonly tuple elements.

Fix: use the appropriate method (resize, reallocate) or remove the
readonly modifier.
`,
  },

  E414: {
    code: 'E414',
    severity: 'error',
    title: 'syntax error',
    message: `{detail}`,
    help: ['see the language syntax documentation'],
    body: `
A syntax-level restriction: mixing || and ?? without parens, for-in loops
(use for-of), keyof outside type position, computed object keys, empty
object literals, export default, etc.

Fix: follow the syntax rule described in the error message.
`,
  },

  E415: {
    code: 'E415',
    severity: 'error',
    title: 'error handling rule violation',
    message: `{detail}`,
    help: ['see the error handling documentation'],
    body: `
TSClang has strict error handling rules:
  - Calls to \`throws\` functions must use '?', '!', or try/catch
  - '?' and '!' are not supported in async functions
  - Cannot use '?' on non-throwing functions
  - Cannot throw or return inside a finally block
  - Functions that throw must declare \`throws\`
  - A Result value must be unpacked before use: check '.ok' / '.value' /
    '.error' — any other property or a bare value use is an error
  - console.* does not implicitly unwrap throws-call results

Fix: follow the error handling rule described in the message.
`,
  },

  E416: {
    code: 'E416',
    severity: 'error',
    title: 'feature not supported',
    message: `{detail}`,
    help: ['see the language features documentation'],
    body: `
This language feature or API is not supported by TSClang. The message
provides specific details about what is unsupported and what to use instead.
`,
  },

  E417: {
    code: 'E417',
    severity: 'error',
    title: 'internal compiler error',
    message: `{detail}`,
    help: ['this is likely a compiler bug — please report it'],
    body: `
The compiler encountered an AST node or construct it does not handle.
This usually indicates a bug in the compiler or an incomplete feature.

Please report this with the input code that triggered it.
`,
  },

  E418: {
    code: 'E418',
    severity: 'error',
    title: 'runtime validation error',
    message: `{detail}`,
    help: ['check the API documentation for valid usage'],
    body: `
A compile-time validation of runtime API usage: DataView bounds,
UTF-8 decode errors, HashMap capacity, signal side effects, memory
ordering parameters, etc.

Fix: follow the API constraint described in the message.
`,
  },

  E419: {
    code: 'E419',
    severity: 'error',
    title: 'compiler error',
    message: `{detail}`,
    help: ['see the error message for details'],
    body: `
A compiler error that does not fit a more specific category.
The message provides the specific details.
`,
  },

  E420: {
    code: 'E420',
    severity: 'error',
    title: 'unknown decorator (strict)',
    message: `unknown decorator '@{name}' — ignored`,
    help: [`built-in decorators are flat names: @static, @readonly, @platform, @struct, @pool, @heap, @arena, @alloc, @packed, @align, @isr, @stack`, `define a custom one with 'decorator function', or remove the strict rule no-unknown-decorator`],
    body: `
The strict rule \`no-unknown-decorator\` escalates warning[W015] to a hard
error: the decorator name is neither built-in nor defined by a
'decorator function', so it would be silently ignored.
`,
  },

  E421: {
    code: 'E421',
    severity: 'error',
    title: 'dynamic String stored in long-lived storage (strict)',
    message: `dynamic String stored in '{dest}' outlives the ring pool (allocator 'static')`,
    help: [
      `rebuild the String right before each use instead of storing it`,
      `or remove the no-transient-string strict rule`,
    ],
    body: `
The strict rule \`no-transient-string\` escalates warning[W017] to a hard
error: on allocator 'static' profiles a dynamic String lives in the ring
buffer _tsc_str_pool and is corrupted once the pool wraps, so storing it
in long-lived storage reads garbage later. See warning[W017].
`,
  },

  E422: {
    code: 'E422',
    severity: 'error',
    title: 'value assigned to a nullable class field',
    message: `assigning a value to a nullable class field requires \`new\` (heap indirection) or \`null\``,
    help: [
      `store a fresh value: 'a.next = new Node()' — the field owns its heap block`,
      `store 'null' to clear the field (the old block is dropped)`,
      `or keep the value in a local: the field must point at heap-allocated storage`,
    ],
    body: `
A nullable field of a user class compiles to a pointer (X*) that owns its
heap block — the owner's X_free cascades the drop. A value-typed RHS has no
heap home to point at: the pointer would dangle the moment the source scope
ends. Only 'null' and 'new X(...)' may be stored (#359 item 1).
`,
  },

  E423: {
    code: 'E423',
    severity: 'error',
    title: 'nullable class field requires heap allocation',
    message: `a nullable class field stores 'new {name}()' — heap indirection is unavailable when allocator is "{allocator}"`,
    help: [
      `use a different allocator profile (heap requires tsc_malloc)`,
      `or model the absence with a sentinel value on a plain field`,
    ],
    body: `
Storing 'new X()' into a nullable class field allocates the pointee with
tsc_malloc so the field can own the block. On allocator 'static' there is no
heap — the store cannot be compiled (#359 item 1).
`,
  },

  E424: {
    code: 'E424',
    severity: 'error',
    title: 'explicit top-level call to main()',
    message: `explicit 'main();' at the top level would run the program twice: a declared 'main' is called automatically by the generated C 'main'`,
    help: [
      `remove the 'main();' statement — the compiler appends the call itself`,
      `top-level code outside 'function main' runs before it, in the C 'main' body`,
    ],
    body: `
Top-level statements of the entry file become the body of the generated C
'main', and a declared 'function main' is invoked automatically at the end
(entry-point convention). An explicit top-level 'main();' is inlined next to
that automatic call — every side effect runs twice (#297). Calling 'main'
from other functions, recursion inside its body, passing it as a value and
calling an imported 'main' (no own declaration — no auto-call) stay legal;
so does calling an 'async function main': the auto-call exists only for a
synchronous 'main', an async one has none and its explicit call is the only
run. The check only fires on a direct top-level call in the entry file, and
only when the entry file declares its own non-async, non-generator 'main'.
`,
  },

  E425: {
    code: 'E425',
    severity: 'error',
    title: 'spread push element type mismatch',
    message: `spread source of 'push(...{src})' is '{srcType}' — expected '{dstType}' (the receiver's element type)`,
    help: [
      `push stores each spread element into the receiver, so element types must match`,
      `convert elements first (e.g. arr.push(...other.map(Number))) or push into an array of the source type`,
    ],
    body: `
Spread-push copies every element of the source array into the receiver
(a.push(...b) — #415). The copy is element-wise, so the source's element type
must equal the receiver's. Unlike TS's structural assignability this is an
exact C-representation match: i32 vs f64, or class A vs class B, do not
convert implicitly in the emitted loop.
`,
  },

  E426: {
    code: 'E426',
    severity: 'error',
    title: 'growth mutator on non-owning array data',
    message: `'{name}.{prop}(...)' grows an array that does not own its backing store: {detail}`,
    help: [
      `growing reallocs the backing store — on foreign memory that is undefined behavior`,
      `grow an owning array instead: .slice() / clone() the view into an owned copy, or preallocate capacity and write by index`,
    ],
    body: `
The growth mutators (push, unshift, splice with insertions, resize,
reallocate — and the a[a.length] = v append idiom, which routes to push)
all call _tsc_arr_data_realloc on the receiver's data pointer. Three
receiver kinds do not own that storage (#422): @static arrays (a fixed
BSS buffer), a[b..c] range views (borrowed views into the source array;
the .slice() METHOD is an owned deep copy, not a view) and
await Promise.all(...) results (the async state machine's slot array,
capacity 0). Reallocating any of them frees static or foreign memory —
undefined behavior — so TSClang rejects the growth at compile time
instead of aborting at runtime. Non-growing operations (index writes,
fill, sort, reverse, pop) stay legal on these receivers.
`,
  },

  E427: {
    code: 'E427',
    severity: 'error',
    title: 'array method on a T[N] fixed array',
    message: `'{name}.{prop}(...)' is not available on a T[N] fixed array: its storage is a plain C array with no Array_ header`,
    help: [
      `a T[N] fixed array supports indexed access (a[i]) and .length only`,
      `copy into a dynamic array to use array methods: const d: i32[] = [a[0], a[1], a[2]]`,
      `per-method C-array implementations (fill/sort/reverse/indexOf/join with compile-time N) are a design follow-up — see #443`,
    ],
    body: `
A T[N] fixed array compiles to a plain C array (int32_t a[3]) — no
Array_T struct, no data/capacity/length header. Array methods are macros
over that header, so any of them against a fixed array emits invalid C
(the #443 wound: seven non-growing methods all failed gcc). Indexed
reads/writes and the compile-time .length never touch the header and
stay legal.
`,
  },

  E428: {
    code: 'E428',
    severity: 'error',
    title: 'T[N] fixed array crossing a function boundary',
    message: `{detail}`,
    help: [
      `a T[N] fixed array has no Array_ header to borrow or copy — Ref<T[]>/Mut<T[]>/T[] parameters cannot receive it`,
      `index the fixed array at the call site, or copy its elements into a dynamic array (const d: i32[] = [a[0], a[1], a[2]])`,
      `widening a fixed array into Ref<T[]>/Mut<T[]> (a stack Array view over the C buffer) is a design follow-up — see #443`,
    ],
    body: `
Fixed arrays do not cross function boundaries in any current shape
(#443): a by-value T[] parameter wants the whole Array_T struct (the
fixed array decays to a bare element pointer), and Ref<T[]>/Mut<T[]>
resolve to Array_T* — the &a conversion emits int32_t(*)[3]. A parameter
DECLARED T[N] is worse: C decay drops the size and the symbol loses its
array-ness entirely (neither isArray nor isFixedArray), so the body
silently bypasses every array gate. All three reject at compile time
until the widening is designed.
`,
  },

  E429: {
    code: 'E429',
    severity: 'error',
    title: 'stored-promise cycle',
    message: `{detail}`,
    help: [
      `a stored promise only starts at its first 'await p' — if nothing awaits it, the call never starts`,
      `break the cycle: await the stored promise in one of its members, or make the call a plain awaited call`,
    ],
    body: `
Mutual stored promises form a cycle TSClang cannot lower: if awaits
consume them the state structs nest into each other (recursive async
needs a heap-allocated state machine, not supported yet — E307's reason),
and if nothing awaits them the cycle is a dead component (a stored call
only starts at its first await, #362 p.2) that TS would have run eagerly
at the stores. Either way compiling on silently would diverge from TS,
so the cycle is rejected. Self-stored recursion that nothing awaits
stays warn-only (W006). This guard also keeps the on-demand pulls of
forward-defined stored callees (#409) free of cycle checks.

  async function a(): Promise<void> { const p = b(); }   // error[E429]
  async function b(): Promise<void> { const q = a(); }
`,
  },
  E430: {
    code: 'E430',
    severity: 'error',
    title: 'unsupported var hoisting',
    message: `{detail}`,
    help: [
      `reorder the code so the 'var' is declared before every use, or`,
      `use a scalar-annotated 'var' and avoid the pattern that needs hoisting`,
    ],
    body: `
TS hoists 'var' bindings to the enclosing function/module scope
(#471). TSClang delivers that by pre-declaring a zero-init scalar at
the top and demoting each source declaration to an assignment — but
only for scalar C types. Bindings whose storage TSClang cannot safely
relocate (owned String/Array/class/pointer inits, for-of/for-in
bindings used outside their loop) are rejected instead of emitting
invalid C.

  console.log(s); var s = "hi";           // error[E430] (String)
  for (var c of arr) {} console.log(c);    // error[E430] (for-of)
`,
  },

  E431: {
    code: 'E431',
    severity: 'error',
    title: "'var' redeclared with a different type",
    message: `{detail}`,
    help: [
      `declare the name once with the final type, or`,
      `keep every redeclaration annotated with the same type`,
    ],
    body: `
TS requires subsequent declarations of one 'var' to have the same type
(TS2403). TSClang maps each name to a single C cell — the first
declaration owns it — so a redeclaration with a different C cell would
silently reinterpret every later value (i32 vs f64 truncates, number vs
String breaks the cell). The scan reports the mismatch instead.

  var x: i32 = 1; var x: f64 = 2.0;    // error[E431] (int32_t vs double)
  var x = 1; var x = "hi";             // error[E431] (number vs String)

An unannotated numeric initializer is the TS 'number' — compatible with
any numeric cell ('var x: i32 = 1; var x = 2;' is fine).
`,
  },

  // ── E4xx: Runtime panics ─────────────────────────────────────────────────
  E401: {
    code: 'E401',
    severity: 'error',
    title: 'division by zero',
    message: `division by zero`,
    help: ['check the divisor before dividing', 'use safe-math mode with try/catch to recover'],
    body: `
Integer division or modulo by zero is undefined behaviour in C and causes a
hardware trap (SIGFPE) on most platforms. TSClang inserts a runtime guard
that panics with a clear message instead.

  let x: i32 = 10;
  let y: i32 = 0;
  let z = x / y;   // panic[E401]: division by zero

Fix: check the divisor before dividing:

  if (y != 0) { let z = x / y; }

Or use safe-math mode with try/catch to recover:

  try { let z = x / y; } catch (e) { /* handle */ }
`,
  },

  E402: {
    code: 'E402',
    severity: 'error',
    title: 'integer overflow in division',
    message: `integer overflow`,
    help: ['check for this edge case explicitly', 'use safe-math mode with try/catch'],
    body: `
Dividing INT_MIN by -1 overflows: the mathematical result (INT_MAX + 1) cannot
be represented in a signed integer of the same width. In C this is undefined
behaviour. TSClang inserts a runtime guard for int32_t and int64_t types.

  let x: i32 = -2147483648;   // INT32_MIN
  let z = x / -1;             // panic[E402]: integer overflow

Fix: check for this edge case explicitly, or use safe-math mode with try/catch.
`,
  },

  E403: {
    code: 'E403',
    severity: 'error',
    title: 'out of memory',
    message: `out of memory`,
    help: ['increase memory budget', 'check for memory leaks or unbounded allocations'],
    body: `
A memory allocation (malloc/realloc) returned NULL. This means the system ran
out of available memory.

On embedded targets with a fixed pool allocator, this means the pool is full.
On desktop, it means the OS refused to allocate more memory.

Fix: reduce the number of live allocations, or increase the pool size / memory
budget for the target.
`,
  },

  E404: {
    code: 'E404',
    severity: 'error',
    title: 'null cast to non-null',
    message: `null cast to non-null`,
    help: ['check for null before casting', 'use optional chaining ?. instead of as'],
    body: `
Casting an optional (opt_T) value to its non-optional type (T) via \`as\`
asserts the value is present. If the optional is empty (null), this is a
runtime panic.

  const opt: opt_i32 = null;
  const v: i32 = opt as i32;   // panic[E404]: null cast to non-null

Fix: check for presence before casting:

  if (opt.has_value) { const v: i32 = opt.value; }
`,
  },

  E405: {
    code: 'E405',
    severity: 'error',
    title: 'array index out of bounds',
    message: `array index {index} out of bounds (length {length})`,
    help: ['check array length before accessing', 'use .get(i) for safe access'],
    body: `
Accessing an array element by index beyond the array's length is undefined
behaviour in C. TSClang inserts a runtime bounds check when the index is
known at compile time to be potentially out of bounds.

  const arr = [1, 2, 3];
  const x = arr[5];   // panic[E405]: array index 5 out of bounds (length 3)

Fix: check the array length before accessing:

  if (i < arr.length) { const x = arr[i]; }
`,
  },

  E406: {
    code: 'E406',
    severity: 'error',
    title: 'parse failure',
    message: `parse error: '{input}' is not a valid {type}`,
    help: ['use tryParse() for safe parsing without panic'],
    body: `
Parsing a string into a number failed because the string does not represent
a valid value of the target type.

  const x = i32.parse("abc");   // panic[E406]: parse error: 'abc' is not a valid integer

Fix: use the \`tryParse()\` variant which returns an optional instead of
panicking:

  const x = i32.tryParse("abc");   // opt_i32 — none
  if (x.has_value) { ... }
`,
  },

  E407: {
    code: 'E407',
    severity: 'error',
    title: 'Math.min/max on empty array',
    message: `Math.{func}: empty array`,
    help: ['check array length before calling Math.min/max'],
    body: `
Calling \`Math.min()\` or \`Math.max()\` with an empty array (or spread of an
empty array) has no defined result. TSClang panics at runtime.

  const arr: i32[] = [];
  const m = Math.min(...arr);   // panic[E407]: Math.min: empty array

Fix: check the array length first:

  if (arr.length > 0) { const m = Math.min(...arr); }
`,
  },

  E408: {
    code: 'E408',
    severity: 'error',
    title: 'pool exhausted',
    message: `pool exhausted: {name}`,
    help: ['increase pool size', 'reduce number of live allocations'],
    body: `
A pool-allocated class's alloc() returned no slot — the fixed-size pool is
full. All slots are in use and no more instances can be created until some
are freed.

  const pool = new Pool(Foo, 4);
  const a = new Foo();  // ok — slot 1
  // ... 4 more allocations
  const f = new Foo();  // panic[E408]: pool exhausted: Foo

Fix: increase the pool size, or free unused instances before allocating new ones.
`,
  },

  E409: {
    code: 'E409',
    severity: 'error',
    title: 'unwrap of failed Result',
    message: `unwrap of failed Result`,
    help: ['handle the error case with try/catch', 'use ?. instead of ! to propagate'],
    body: `
The \`!\` operator unwraps a Result, asserting success. If the function
returned an error, this is a runtime panic.

  function risky(): throws Error { ... }
  const v = risky()!;   // panic[E409] if risky() throws

Fix: handle the error with try/catch, or propagate with \`?\`:

  try { const v = risky(); } catch (e) { /* handle */ }
`,
  },

  E410: {
    code: 'E410',
    severity: 'error',
    title: 'heap not available on this platform',
    message: `heap not available on this platform`,
    help: ['use stack allocation', 'configure an allocator for this target'],
    body: `
The target platform does not have a heap allocator (e.g. NES, retro targets
with allocator: "none"). Any operation that requires dynamic allocation will
panic.

  const arr = new Array<i32>(10);   // panic[E410]: heap not available on NES

Fix: use stack-allocated arrays or a static pool, or configure an allocator
for the target.
`,
  },

  E411: {
    code: 'E411',
    severity: 'error',
    title: 'uncaught throw',
    message: `uncaught throw`,
    help: ['declare the function as throws', 'wrap the call in try/catch'],
    body: `
A \`throw\` statement was executed in a function that does not declare
\`throws\`, and the throw was not caught by a try/catch. This is a runtime
panic — the error cannot be propagated.

  function f(): void {
    throw new Error("boom");   // panic[E411]: uncaught throw
  }

Fix: declare the function as \`throws\`, or wrap the call in try/catch:

  function f(): throws Error {
    throw new Error("boom");   // ok — propagates to caller
  }
`,
  },

  // ── W0xx: Warnings ───────────────────────────────────────────────────────
  W001: {
    code: 'W001',
    severity: 'warning',
    title: 'condition is always true',
    message: `condition is always true`,
    help: ['the condition will always evaluate to true'],
    body: `
A class, Array, Map, or Set used as a boolean condition is always truthy.
This may indicate a logic error — the condition will never be false.

  const arr = [1, 2, 3];
  if (arr) { ... }   // warning[W001]: condition is always true
`,
  },

  W002: {
    code: 'W002',
    severity: 'warning',
    title: 'condition is always false',
    message: `condition is always false`,
    help: ['the condition will always evaluate to false', 'the branch is dead code'],
    body: `
A condition that can never be true produces dead code. This may indicate a
logic error or an impossible check after a previous assertion.

  const s: string = "hello";
  if (s == null) { ... }   // warning[W002]: condition is always false
`,
  },

  W003: {
    code: 'W003',
    severity: 'warning',
    title: 'switch on enum is not exhaustive',
    message: `switch on enum '{name}' is not exhaustive`,
    help: ['add a default case', 'handle all enum variants'],
    body: `
A switch on an enum type does not cover all variants and has no default case.
If a new variant is added later, the switch will silently skip it.

  switch (color) {
    case Color.Red:   ...; break;
    case Color.Green: ...; break;
    // missing Color.Blue — warning[W003]
  }

Fix: add a default case or handle all variants explicitly.
`,
  },

  W004: {
    code: 'W004',
    severity: 'warning',
    title: 'native block used',
    message: `native block used`,
    help: ['native blocks contain platform-specific C code', 'ensure the C code is correct and portable'],
    body: `
A \`native\` block embeds raw C code directly. This bypasses TSClang's type
system and ownership rules. Review the embedded C carefully.

  native<int> {
    return some_c_function();
  }
`,
  },

  W005: {
    code: 'W005',
    severity: 'warning',
    title: 'unsafe block used',
    message: `unsafe block used`,
    help: ['unsafe blocks bypass ownership and type checks', 'review carefully for memory safety'],
    body: `
An \`unsafe\` block disables certain compile-time checks (ownership, borrow,
type narrowing). This is intended for low-level interop but should be used
sparingly.

  unsafe {
    // raw pointer manipulation, etc.
  }
`,
  },

  W006: {
    code: 'W006',
    severity: 'warning',
    title: 'async recursion requires heap allocation',
    message: `async function '{name}' recurses; heap allocation required for state machine`,
    help: ['consider an iterative approach to avoid heap allocation'],
    body: `
An async function that calls itself (directly or indirectly) requires heap
allocation for the state machine, because each recursion level needs its own
state. On heapless targets, this is not possible.

  async function recurse(n: i32): Promise<void> {
    if (n > 0) await recurse(n - 1);   // warning[W006]
  }

Fix: rewrite as an iterative loop if possible.
`,
  },

  W007: {
    code: 'W007',
    severity: 'warning',
    title: 'struct field padding inefficiency',
    message: `struct '{name}' has inefficient field padding ({bytes} bytes wasted)`,
    help: ['reorder fields by decreasing alignment to reduce padding', 'use @packed to eliminate padding'],
    body: `
Struct fields are laid out in declaration order with C alignment rules.
Suboptimal ordering wastes memory on padding between fields.

  class Bad { a: u8; b: i64; c: u8; }   // 24 bytes, 14 wasted
  class Good { b: i64; a: u8; c: u8; }  // 16 bytes, 6 wasted

Fix: order fields by decreasing alignment (largest first).
`,
  },

  W008: {
    code: 'W008',
    severity: 'warning',
    title: 'move from const binding in strict mode',
    message: `cannot move from const binding '{name}' in strict mode`,
    help: ['declare the variable with let if you intend to move it'],
    body: `
In strict mode, moving a value out of a \`const\` binding produces a warning
(in non-strict mode this is allowed). Moving from const leaves the binding
in an invalid state.

  const s: string = "hello";
  const t = s;   // warning[W008]: move from const in strict mode

Fix: declare the source variable with \`let\`.
`,
  },

  W009: {
    code: 'W009',
    severity: 'warning',
    title: 'readonly class with mut method',
    message: `class '{name}' has all readonly fields but contains mut method '{method}'`,
    help: ['consider making the method non-mut', 'or add mutable fields if mutation is intended'],
    body: `
A class where all fields are \`readonly\` has a \`mut\` method. Since the method
cannot modify any fields, the \`mut\` qualifier is likely unnecessary and
prevents calling the method on const bindings.

  class Counter {
    readonly count: i32;
    mut inc(): void { ... }   // warning[W009]: no mutable fields
  }

Fix: remove \`mut\` from the method, or add mutable fields.
`,
  },

  W010: {
    code: 'W010',
    severity: 'warning',
    title: 'blocking Mutex.lock() in async context',
    message: `Mutex.lock() in async function '{name}' blocks the event loop`,
    help: ['use Mutex.tryLock() for non-blocking acquisition'],
    body: `
Calling \`Mutex.lock()\` inside an async function blocks the event loop until
the lock is acquired. This can cause deadlocks or stall other async tasks.

  async function work(m: Mutex): Promise<void> {
    m.lock();   // warning[W010]: blocks event loop
    // ...
    m.unlock();
  }

Fix: use \`tryLock()\` and yield if the lock is not available.
`,
  },

  W011: {
    code: 'W011',
    severity: 'warning',
    title: 'expensive type on 8-bit target',
    message: `{type} is expensive on 8-bit target`,
    help: ['consider using i32 or fixed-point decimal instead'],
    body: `
On 8-bit targets (AVR, etc.), 64-bit integer and float operations are
emulated in software and are very slow. The compiler warns when these types
are used.

  let x: i64 = 0;   // warning[W011]: i64 on 8-bit target

Fix: use \`i32\` or \`u32\` if the range suffices, or use fixed-point
decimal types (d8, d16) for fractional values.
`,
  },

  W012: {
    code: 'W012',
    severity: 'warning',
    title: 'implicit coercion in mixed-type equality',
    message: `'{op}' implicitly coerces {left} and {right} to number (JS Abstract Equality)`,
    help: ['convert both sides to the same type explicitly (e.g. n.toString() == s)', 'enable the no-mixed-eq strict rule to make mixed comparisons a hard error'],
    body: `
'\`==\`' between different scalar categories coerces both operands to number
using ECMAScript Abstract Equality semantics: boolean -> 0/1, string ->
JS ToNumber ("1" -> 1, "12px" -> NaN, "" -> 0, "0x1A" -> 26). The result
matches TypeScript/JavaScript runtime behavior, but the type mix is usually
unintended — that is why it is only a warning, and the strict rule
\`no-mixed-eq\` turns it into error[E125].

  1 == "1";    // warning[W012] — true
  1 == "a";    // warning[W012] — false (NaN)
  1 === "1";   // error[E125] — '===' never coerces
`,
  },

  W014: {
    code: 'W014',
    severity: 'warning',
    title: 'unchecked Result field access',
    message: `'.{prop}' of Result variable '{name}' is read without any '.ok' check in this function`,
    help: [`check '.ok' before reading '.value'/'.error': the inactive union field is undefined behavior in C`],
    body: `
A Result<T, E> box is a tagged union: '.value' is valid only when '.ok' is
true, '.error' only when it is false. Reading the inactive field of the C
union is undefined behavior. A full data-flow proof is out of scope, so the
compiler warns when a function reads '.value'/'.error' of a Result variable
and never reads '.ok' anywhere in the same function body.

  const r = risky();
  console.log(r.value);    // warning[W014]: '.ok' never checked

  const r2 = risky();
  const ok = r2.ok;        // any read of '.ok' counts, indirect too
  if (ok) console.log(r2.value);

Heuristic (level 1): presence of an '.ok' read, not its position — even a
check placed after the read suppresses the warning. False negatives are
possible; false positives are not.
`,
  },

  W015: {
    code: 'W015',
    severity: 'warning',
    title: 'unknown decorator',
    message: `unknown decorator '@{name}' — ignored`,
    help: [`built-in decorators are flat names: @static, @readonly, @platform, @struct, @pool, @heap, @arena, @alloc, @packed, @align, @isr, @stack`, `define a custom one with 'decorator function'`, `enable the no-unknown-decorator strict rule to make it a hard error`],
    body: `
The decorator name is neither a built-in nor a 'decorator function' defined
in this file, so it has no effect — the declaration compiles without it.
A typo like '@sttic' or a not-yet-implemented decorator ('@signal',
'@inline') is invisible otherwise, hence the warning.

  @signal                 // warning[W015] — not implemented yet (#233)
  class Emitter { v: i32 = 1 }

Built-in decorators are flat names; a dotted '@a.b' is always unknown.
The strict rule \`no-unknown-decorator\` turns this into error[E420].
`,
  },

  // W013 (snapshot-capture divergence) retired with shared-cell closures
  // (#295 v2c): arrows now capture same-block primitives/strings through a
  // shared cell — TS-true semantics, nothing left to warn about.

  W016: {
    code: 'W016',
    severity: 'warning',
    title: 'unchecked discriminated union payload',
    message: `'.{prop}' of discriminated union variable '{name}' is read without any '.{tag}' check in this function`,
    help: [`check '.{tag}' before reading payload fields: the inactive union slot is undefined behavior in C`],
    body: `
A discriminated union compiles to a tagged struct with a C union payload:
a field is valid only in the variant its tag selects. Reading the slot of a
dormant variant is undefined behavior. A full data-flow proof is out of
scope, so the compiler warns when a function reads a payload field of a
discriminated-union variable and never reads its tag field anywhere in the
same function body.

  type Res = { ok: true; value: i32 } | { ok: false; error: i32 };
  const r: Res = { ok: true, value: 42 };
  console.log(r.value);    // warning[W016]: '.ok' never checked

  if (r.ok) console.log(r.value);    // tag read — no warning

Heuristic (level 1, same as W014): presence of a tag read, not its
position — even a check placed after the read suppresses the warning.
False negatives are possible; false positives are not.
`,
  },

  W017: {
    code: 'W017',
    severity: 'warning',
    title: 'dynamic String stored in long-lived storage',
    message: `dynamic String stored in '{dest}' outlives the ring pool (allocator 'static')`,
    help: [
      `concat/template/toString results live in _tsc_str_pool and are corrupted once the pool wraps`,
      `rebuild the String right before each use instead of storing it`,
      `enable the no-transient-string strict rule to make it a hard error`,
    ],
    body: `
On profiles with allocator 'static' there is no heap: a dynamic String
(concatenation, template literal with substitutions, toString/String(x)
conversion) lives in the ring buffer _tsc_str_pool (TSC_STR_POOL_SIZE,
256 B by default). When the pool wraps, new strings silently overwrite
old ones — retain/release are no-ops there, so storing such a String in
long-lived storage (a top-level variable, an object field, a container
element) and reading it later reads garbage.

  let lastError: string = "";            // top-level
  function handle(p: string): void {
    lastError = "cannot open: " + p;      // warning[W017]
  }

The transient pattern is fine and stays silent — build, use, drop:

  function handle(p: string): void {
    const msg = "cannot open: " + p;      // local — no warning
    console.log(msg);
  }

Local variables never warn: their lifetime is the expression's scope.
Fields and container elements are treated as long-lived regardless of
the owner's actual lifetime (conservative in the safe direction).
The strict rule \`no-transient-string\` turns this into error[E421].
`,
  },

  W018: {
    code: 'W018',
    severity: 'warning',
    title: 'heap literal in loop body',
    message: `heap literal in loop body: {what} allocates on every iteration (allocator 'static')`,
    help: [
      `each iteration allocates a fresh store from the pool and frees it — churn grows with the trip count`,
      `hoist the literal out of the loop (e.g. into a const) if its contents never change`,
    ],
    body: `
On profiles with allocator 'static' a heap-backed literal (an array
literal, Array.of(...), Object.keys(...)) inside a loop body allocates
its backing store from the static pool on every iteration and frees it
at the iteration's end. The semantics are correct — no leak, each
iteration sees its own store — but for long loops this is pool churn:
the allocation pattern repeats, and with other allocations interleaved
the pool fragments.

  function process(): usize {
    let total: usize = 0;
    for (let i = 0; i < 3; i++) {
      let parts = ["a", "b"];   // warning[W018]: allocates per iteration
      total = total + parts.length;
    }
    return total;
  }

Hoist the literal when it does not depend on loop variables:

  const parts = ["a", "b"];     // allocated once
  function process(): usize {
    let total: usize = 0;
    for (let i = 0; i < 3; i++) {
      total = total + parts.length;
    }
    return total;
  }

The warning fires only on allocator 'static' — on the desktop heap
allocator a per-iteration malloc/free is ordinary and harmless.
Detection is heuristic: the literal's syntactic position decides, so a
literal whose value depends on loop variables cannot be hoisted — the
warning is a hint, not an error.
`,
  },
} satisfies Record<string, DiagnosticEntry>;

// Derive a union of all valid codes from the registry.
// Usage: function foo(code: DiagnosticCode) — catches typos at compile time.
export type DiagnosticCode = keyof typeof DIAGNOSTICS;

// Look up a diagnostic entry by code (case-insensitive).
// Returns null if the code is not registered.
export function lookupDiagnostic(code: string): DiagnosticEntry | null {
  return (DIAGNOSTICS as Record<string, DiagnosticEntry>)[code.toUpperCase()] ?? null;
}

// Format a diagnostic entry for `tsclang explain <CODE>`.
// Returns null if the code is unknown.
export function explainError(code: string): string | null {
  const entry = lookupDiagnostic(code);
  if (!entry) return null;
  return `${entry.code}: ${entry.title}\n${entry.body.trimEnd()}\n`;
}

// Substitute {name} placeholders in a template string with actual values.
// ICU MessageFormat-compatible: {name} → params[name].
// Unknown placeholders are left as-is.
export function substituteParams(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const val = params[key];
    return val !== undefined ? String(val) : match;
  });
}

// A fully resolved diagnostic — message and help have params substituted.
// This is what external consumers (CLI formatters, test engine) should use.
export interface ResolvedDiagnostic {
  code: string;
  severity: Severity;
  title: string;
  message: string;
  help: string[];
}

// i18n-ready diagnostic resolution.
//
// Looks up the code (case-insensitive), substitutes params into message + help,
// and returns a ResolvedDiagnostic.
//
// locale: defaults to 'en'. Only 'en' is currently available (the DIAGNOSTICS
// registry IS the English catalog). When translations are added, this function
// will check a LOCALE_OVERRIDES map first, then fall back to the English registry.
//
// Returns null if the code is not registered.
export function resolveDiagnostic(
  code: string,
  params?: Record<string, string | number>,
  locale = 'en',
): ResolvedDiagnostic | null {
  void locale; // placeholder — only 'en' available; future: check LOCALE_OVERRIDES[locale][code]
  const entry = lookupDiagnostic(code);
  if (!entry) return null;
  return {
    code: entry.code,
    severity: entry.severity,
    title: entry.title,
    message: substituteParams(entry.message, params),
    help: (entry.help ?? []).map(h => substituteParams(h, params)),
  };
}
