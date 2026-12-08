#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t v; String tag; } Counter;

static Counter *Counter_clone(const Counter *self) {
    Counter *_r = (Counter *)tsc_arc_alloc(sizeof(Counter));
    *_r = *self;
    _r->_refcount = 1;
    _r->_weakcount = 0;
    tsc_string_retain(_r->tag);
    return _r;
}

static void Counter_free(Counter *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

int main(void) {
    TSC_INIT();
    Counter *a = tsc_arc_alloc(sizeof(Counter));
    a->v = 5;
    { String _tsc_tmp = STR_LIT("bolt"); tsc_string_retain(_tsc_tmp); tsc_string_release(a->tag); a->tag = _tsc_tmp; }
    Counter *b = Counter_clone(a);
    b->v = 99;
    tsc_out_i32(a->v);
    tsc_out_ch('\n');
    tsc_out_i32(b->v);
    tsc_out_ch('\n');
    tsc_out_string(b->tag);
    tsc_out_ch('\n');
    Counter_free(b); tsc_arc_release(b);
    tsc_arc_release(a);
    return 0;
}
