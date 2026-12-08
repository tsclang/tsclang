#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t value; } Node;

Node *mk(void) {
    Node *n = tsc_arc_alloc(sizeof(Node));
    n->value = 3;
    return n;
}

void run(void) {
    Node *a = mk();
    Node *b = tsc_arc_retain(a);
    tsc_out_i32(b->value);
    tsc_out_ch('\n');
    tsc_arc_release(b);
    tsc_arc_release(a);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_arcs());
    run();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_arcs());
    return 0;
}
