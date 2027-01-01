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

static void _closure_1_fn(_closure_1_env *env, tsc_closure f) {
    env->_outer->hits++;
    ((void (*)(void *, int32_t))f.fn)(f.env, 1);
}

typedef struct { tsc_env_hdr _hdr; _nested_0_env *_outer; } _closure_2_env;

static void _closure_2_destroy(void *_env) {
    _closure_2_env *env = (_closure_2_env *)_env;
    tsc_env_release(env->_outer);
}

static void _closure_2_fn(_closure_2_env *env, int32_t n) {
    env->_outer->hits = (int32_t)((uint32_t)env->_outer->hits + (uint32_t)n);
}

void _tsc_main(void) {
    _nested_0_env *env = tsc_malloc(sizeof(_nested_0_env));
    *env = (_nested_0_env){._hdr = {._refcount = 1, ._destroy = _nested_0_env_destroy}};
    env->hits = 0;
    tsc_env_retain(env);
    tsc_env_retain(env);
    _closure_2_env *_lambda_env_2 = tsc_malloc(sizeof(_closure_2_env));
    *_lambda_env_2 = (_closure_2_env){._hdr = {._refcount = 1, ._destroy = _closure_2_destroy}, ._outer = env};
    _closure_1_env _iife_env_2 = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, ._outer = env};
    ((void (*)(void *, tsc_closure))_closure_1_fn)(&_iife_env_2, (tsc_closure){.env = _lambda_env_2, .fn = (void*)_closure_2_fn});
    _closure_1_destroy(&_iife_env_2);
    String _tmp_0 = tsc_string_format("%d", env->hits);
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
    tsc_env_release(env);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
