#include "runtime.h"
#include <stdlib.h>

typedef struct { int32_t value; } Node;

static Node *n = NULL;

int32_t peek(void) {
    return n->value;
}

void _tsc_main(void) {
    tsc_out_i32(peek());
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    Node *_heap_0 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_0 = (Node){ .value = 1 };
    n = _heap_0;
    _tsc_main();
    return 0;
}
