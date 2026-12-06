#include "runtime.h"
#include <stdlib.h>

typedef struct B B;
typedef struct { B *b; } A;

struct B { A *a; };

static void A_free(A *);
static void B_free(B *self) {
    if (!self) return;
    if (self->a != NULL) { A_free(self->a); tsc_free(self->a); }
}

static void A_free(A *self) {
    if (!self) return;
    if (self->b != NULL) { B_free(self->b); tsc_free(self->b); }
}

void _tsc_main(void) {
    A x = { .b = NULL };
    B *_heap_0 = (B *)tsc_malloc(sizeof(B));
    *_heap_0 = (B){ .a = NULL };
    if (x.b != NULL) { B_free(x.b); tsc_free(x.b); }
    x.b = _heap_0;
    A *_heap_1 = (A *)tsc_malloc(sizeof(A));
    *_heap_1 = (A){ .b = NULL };
    if (x.b->a != NULL) { A_free(x.b->a); tsc_free(x.b->a); }
    x.b->a = _heap_1;
    A_free(&x);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
