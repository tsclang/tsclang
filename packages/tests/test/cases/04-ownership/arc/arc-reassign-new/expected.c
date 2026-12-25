#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t value; } Node;

void run(void) {
    Node *x = tsc_arc_alloc(sizeof(Node));
    x->value = 1;
    { Node *_tsc_arc_0 = tsc_arc_alloc(sizeof(Node));
      if (x != NULL) { tsc_arc_release(x); };
      x = _tsc_arc_0; }
    x->value = 2;
    tsc_out_i32(x->value);
    tsc_out_ch('\n');
    tsc_arc_release(x);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_arcs());
    run();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_arcs());
    return 0;
}
