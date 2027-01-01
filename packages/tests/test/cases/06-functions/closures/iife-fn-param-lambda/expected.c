#include "runtime.h"

typedef struct { tsc_env_hdr _hdr; int32_t hits; } _nested_0_env;

static void _nested_0_env_destroy(void *_env) {
    _nested_0_env *env = (_nested_0_env *)_env;
}

typedef struct { tsc_env_hdr _hdr; _nested_0_env *_outer; } _closure_1_env;

static void _closure_1_destroy(void *_env) {
    _closure_1_env *env = (_closure_1_env *)_env;
    tsc_env_release(env->_outer);
}

static void _closure_1_fn(_closure_1_env *env, int32_t n) {
    env->_outer->hits = (int32_t)((uint32_t)env->_outer->hits + (uint32_t)n);
}

static void _lambda_0_void(void *_env, tsc_closure f) {
    ((void (*)(void *, int32_t))f.fn)(f.env, 2);
}

void _tsc_main(void) {
    _nested_0_env *env = tsc_malloc(sizeof(_nested_0_env));
    *env = (_nested_0_env){._hdr = {._refcount = 1, ._destroy = _nested_0_env_destroy}};
    env->hits = 0;
    tsc_env_retain(env);
    _closure_1_env *g_env = tsc_malloc(sizeof(_closure_1_env));
    *g_env = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, ._outer = env};
    tsc_closure g = {.env = g_env, .fn = (void*)_closure_1_fn};
    _lambda_0_void(((void *)0), g);
    String _tmp_0 = tsc_string_format("%d", env->hits);
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
    tsc_env_release(g_env);
    tsc_env_release(env);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
