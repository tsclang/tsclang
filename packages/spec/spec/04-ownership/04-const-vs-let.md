## `const` vs `let`

> Spec status: unverified · #205

- `const obj` — нельзя вызывать `mut` методы, нельзя передать как `Mut`, нельзя move
- `let obj` — можно всё

```typescript
function foo(c: Mut<Counter>) { c.increment(); }

const c = new Counter();
foo(c);   // ошибка: const нельзя передать как Mut

let c2 = new Counter();
foo(c2);  // ok

// move из const — запрещён
const arr = [user1, user2];
let b = arr;       // ошибка: cannot move out of const
                   // hint: use Arc<T> if shared ownership is needed

const arr2: Arc<User[]> = [user1, user2];
let b2 = arr2;     // ok — retain, не move
```

`const` фиксирует **привязку**, а не содержимое (interior mutability, #430):

- рост const-массива **легален** — `const a: i32[] = [1]; a.push(2);`,
  `a[a.length] = 3;`, `a.unshift(0);` (П2-паритет: TypeScript разрешает);
- запись по индексу в пределах length легальна — `a[0] = 9;`;
- рост переаллоцирует хранилище, на которое указывает заголовок, — заголовок
  не перепривязывается, поэтому E003 не возникает;
- `let b = a;` (move из const) и `arr.push(constItem)` — по-прежнему E003.


