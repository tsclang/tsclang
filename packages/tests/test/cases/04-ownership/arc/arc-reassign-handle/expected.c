#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t value; } Node;

void run(void) {
    Node *a = tsc_arc_alloc(sizeof(Node));
    Node *b = tsc_arc_alloc(sizeof(Node));
    { if (a) tsc_arc_retain(a); if (b != NULL) { tsc_arc_release(b); } b = a; }
    tsc_out_i32(a->value);
    tsc_out_ch('\n');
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
