#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t v; } Counter;

static Counter *Counter_clone(const Counter *self) {
    Counter *_r = (Counter *)tsc_arc_alloc(sizeof(Counter));
    *_r = *self;
    _r->_refcount = 1;
    _r->_weakcount = 0;
    return _r;
}

int main(void) {
    TSC_INIT();
    Counter *a = tsc_arc_alloc(sizeof(Counter));
    a->v = 7;
    Counter *b = Counter_clone(a);
    b->v = 42;
    tsc_out_i32(a->v);
    tsc_out_ch('\n');
    tsc_out_i32(b->v);
    tsc_out_ch('\n');
    tsc_arc_release(b);
    tsc_arc_release(a);
    return 0;
}
