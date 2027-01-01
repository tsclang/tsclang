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

static int32_t _closure_1_fn(_closure_1_env *env, int32_t v) {
    env->_outer->hits = (int32_t)((uint32_t)env->_outer->hits + (uint32_t)1);
    return v;
}

void _tsc_main(void) {
    _nested_0_env *env = tsc_malloc(sizeof(_nested_0_env));
    *env = (_nested_0_env){._hdr = {._refcount = 1, ._destroy = _nested_0_env_destroy}};
    env->hits = 0;
    tsc_env_retain(env);
    _closure_1_env _iife_env_1 = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, ._outer = env};
    const int32_t r = ((int32_t (*)(void *, int32_t))_closure_1_fn)(&_iife_env_1, 5);
    _closure_1_destroy(&_iife_env_1);
    String _tmp_0 = tsc_string_format("%d", r);
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
    String _tmp_1 = tsc_string_format("%d", env->hits);
    tsc_out_string(_tmp_1);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_1);
    tsc_env_release(env);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
