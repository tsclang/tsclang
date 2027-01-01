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

static int32_t _closure_1_fn(_closure_1_env *env, int32_t x) {
    return (int32_t)((uint32_t)x + (uint32_t)env->_outer->k);
}

void probe(void) {
    _nested_0_env *env = tsc_malloc(sizeof(_nested_0_env));
    *env = (_nested_0_env){._hdr = {._refcount = 1, ._destroy = _nested_0_env_destroy}};
    env->k = 10;
    (void)printf("a0=%u\n", (unsigned)tsc_debug_total_allocs());
    tsc_env_retain(env);
    _closure_1_env *f_env = tsc_malloc(sizeof(_closure_1_env));
    *f_env = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, ._outer = env};
    tsc_closure f = {.env = f_env, .fn = (void*)_closure_1_fn};
    (void)printf("a1=%u\n", (unsigned)tsc_debug_total_allocs());
    tsc_out_i32(((int32_t (*)(void *, int32_t))f.fn)(f.env, 5));
    tsc_out_ch('\n');
    tsc_env_release(f_env);
    tsc_env_release(env);
}

int main(void) {
    TSC_INIT();
    probe();
    return 0;
}
