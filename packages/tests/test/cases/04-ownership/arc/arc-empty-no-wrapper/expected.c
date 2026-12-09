#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t v; } Empty;

void run(void) {
    Empty *x = tsc_arc_alloc(sizeof(Empty));
    x->v = 1;
    tsc_out_i32(x->v);
    tsc_out_ch('\n');
    tsc_arc_release(x);
}

int main(void) {
    TSC_INIT();
    run();
    return 0;
}
