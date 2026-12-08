#include "runtime.h"

typedef struct { int32_t x; } Inner;
typedef struct { int32_t _refcount; int32_t _weakcount; int32_t v; String tag; Inner inner; } Outer;

static Inner Inner_clone(const Inner *self) {
    return *self;
}

static Outer *Outer_clone(const Outer *self) {
    Outer *_r = (Outer *)tsc_arc_alloc(sizeof(Outer));
    *_r = *self;
    _r->_refcount = 1;
    _r->_weakcount = 0;
    tsc_string_retain(_r->tag);
    _r->inner = Inner_clone(&self->inner);
    return _r;
}

static void Outer_free(Outer *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

int main(void) {
    TSC_INIT();
    Outer *a = tsc_arc_alloc(sizeof(Outer));
    { String _tsc_tmp = STR_LIT("deep"); tsc_string_retain(_tsc_tmp); tsc_string_release(a->tag); a->tag = _tsc_tmp; }
    a->inner.x = 10;
    Outer *b = Outer_clone(a);
    b->v = 99;
    b->inner.x = 77;
    tsc_out_i32(a->inner.x);
    tsc_out_ch('\n');
    tsc_out_i32(b->inner.x);
    tsc_out_ch('\n');
    tsc_out_string(b->tag);
    tsc_out_ch('\n');
    Outer_free(b); tsc_arc_release(b);
    tsc_arc_release(a);
    return 0;
}
