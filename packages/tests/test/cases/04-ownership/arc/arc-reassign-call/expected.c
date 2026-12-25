#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t value; } Node;

Node *mk_i32(int32_t v) {
    Node *n = tsc_arc_alloc(sizeof(Node));
    n->value = v;
    return n;
}

void run(void) {
    Node *a = tsc_arc_alloc(sizeof(Node));
    { Node *_tsc_arc_r = mk_i32(5); if (a != NULL) { tsc_arc_release(a); } a = _tsc_arc_r; }
    tsc_out_i32(a->value);
    tsc_out_ch('\n');
    tsc_arc_release(a);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_arcs());
    run();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_arcs());
    return 0;
}
