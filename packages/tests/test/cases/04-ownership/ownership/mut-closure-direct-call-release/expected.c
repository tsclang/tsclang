#include "runtime.h"

typedef struct { int32_t count; } Counter;

typedef struct { tsc_env_hdr _hdr; Counter *c; } _closure_0_env;

static void _closure_0_destroy(void *_env) {
    _closure_0_env *env = (_closure_0_env *)_env;
}

static void _closure_0_fn(_closure_0_env *env) {
    env->c->count = (int32_t)((uint32_t)env->c->count + (uint32_t)10);
}

int main(void) {
    TSC_INIT();
    Counter c = { .count = 0 };
    c.count = 5;
    _closure_0_env *fn_env = tsc_malloc(sizeof(_closure_0_env));
    *fn_env = (_closure_0_env){._hdr = {._refcount = 1, ._destroy = _closure_0_destroy}, .c = &c};
    tsc_closure fn = {.env = fn_env, .fn = (void*)_closure_0_fn};
    ((void (*)(void *))fn.fn)(fn.env);
    tsc_out_i32(c.count);
    tsc_out_ch('\n');
    tsc_env_release(fn_env);
    return 0;
}
