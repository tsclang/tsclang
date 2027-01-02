#include "runtime.h"

typedef struct { int32_t (*getX)(void *self); } Shape_vtable;
typedef struct { void *self; const Shape_vtable *vtable; } Shape;

typedef struct { int32_t x; } Pt;

typedef struct { tsc_env_hdr _hdr; int32_t x; } _closure_0_env;

static void _closure_0_destroy(void *_env) {
    _closure_0_env *env = (_closure_0_env *)_env;
}

static int32_t _closure_0_fn(_closure_0_env *env) {
    return env->x + 1;
}

static int32_t Pt_getX(void *_self) {
    Pt *self = (Pt *)_self;
    (void)self;
    return self->x;
}

static const Shape_vtable Pt_Shape_vtable = { .getX = Pt_getX };

int32_t f_Shape(Shape p) {
    int32_t x = 0;
    int32_t out = x;
    x = 100;
    int32_t r = {0};
    if (p.vtable == &Pt_Shape_vtable) {
        int32_t x = ((Pt*)p.self)->x;
        _closure_0_env _iife_env_0 = (_closure_0_env){._hdr = {._refcount = 1, ._destroy = _closure_0_destroy}, .x = x};
        r = ((int32_t (*)(void *))_closure_0_fn)(&_iife_env_0);
        _closure_0_destroy(&_iife_env_0);
    }
    else { r = 0; }
    return (int32_t)((uint32_t)out + (uint32_t)r);
}

int main(void) {
    TSC_INIT();
    Pt p = {0};
    p.x = 7;
    Shape _p_p = { .self = &p, .vtable = &Pt_Shape_vtable };
    tsc_out_i32(f_Shape(_p_p));
    tsc_out_ch('\n');
    return 0;
}
