#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t value; } Box;

static Box Box_new(int32_t v) {
    Box self = {0};
    self.value = v;
    return self;
}

void toShared_arc_Box(Box *x) {
    tsc_out_i32(x->value);
    tsc_out_ch('\n');
}

void fwd_arc_Box(Box *x) {
    toShared_arc_Box(x);
}

void _tsc_main(void) {
    Box *a = tsc_arc_alloc(sizeof(Box));
    *a = Box_new(7);
    a->_refcount = 1;
    fwd_arc_Box(a);
    tsc_arc_release(a);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
