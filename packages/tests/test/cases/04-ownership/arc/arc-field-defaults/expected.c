#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t v; } Box;

int main(void) {
    TSC_INIT();
    Box *a = tsc_arc_alloc(sizeof(Box));
    a->v = 7;
    tsc_out_i32(a->v);
    tsc_out_ch('\n');
    Box *b = tsc_arc_alloc(sizeof(Box));
    b->v = 7;
    tsc_out_i32(b->v);
    tsc_out_ch('\n');
    tsc_arc_release(b);
    tsc_arc_release(a);
    return 0;
}
