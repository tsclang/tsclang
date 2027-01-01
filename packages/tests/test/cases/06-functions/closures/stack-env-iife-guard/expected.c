#include "runtime.h"

typedef struct { tsc_env_hdr _hdr; int32_t k; } _nested_0_env;

static void _nested_0_env_destroy(void *_env) {
    _nested_0_env *env = (_nested_0_env *)_env;
}

typedef struct { tsc_env_hdr _hdr; _nested_0_env *_outer; } _closure_1_env;

static void _closure_1_destroy(void *_env) {
    _closure_1_env *env = (_closure_1_env *)_env;
    tsc_env_release(env->_outer);
}

typedef struct { tsc_env_hdr _hdr; int32_t v; _closure_1_env *_outer; } _closure_3_env;

static void _closure_3_destroy(void *_env) {
    _closure_3_env *env = (_closure_3_env *)_env;
    tsc_env_release(env->_outer);
}

static int32_t _closure_3_fn(_closure_3_env *env) {
    return (int32_t)((uint32_t)env->_outer->_outer->k + (uint32_t)env->v);
}

static int32_t _closure_1_fn(_closure_1_env *env, int32_t v) {
    tsc_env_retain(env);
    _closure_3_env *f_env = tsc_malloc(sizeof(_closure_3_env));
    *f_env = (_closure_3_env){._hdr = {._refcount = 1, ._destroy = _closure_3_destroy}, .v = v, ._outer = env};
    tsc_closure f = {.env = f_env, .fn = (void*)_closure_3_fn};
    int32_t _ret_0 = ((int32_t (*)(void *))f.fn)(f.env);
    tsc_env_release(f_env);
    return _ret_0;
}

void probe(void) {
    _nested_0_env *env = tsc_malloc(sizeof(_nested_0_env));
    *env = (_nested_0_env){._hdr = {._refcount = 1, ._destroy = _nested_0_env_destroy}};
    env->k = 10;
    const int32_t five = 5;
    (void)printf("a0=%u\n", (unsigned)tsc_debug_live_heap());
    tsc_env_retain(env);
    _closure_1_env *_iife_env_3 = tsc_malloc(sizeof(_closure_1_env));
    *_iife_env_3 = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, ._outer = env};
    const int32_t r = ((int32_t (*)(void *, int32_t))_closure_1_fn)(_iife_env_3, five);
    tsc_env_release(_iife_env_3);
    (void)printf("a1=%u\n", (unsigned)tsc_debug_live_heap());
    tsc_out_i32(r);
    tsc_out_ch('\n');
    tsc_out_i32(env->k);
    tsc_out_ch('\n');
    tsc_env_release(env);
}

int main(void) {
    TSC_INIT();
    probe();
    return 0;
}
