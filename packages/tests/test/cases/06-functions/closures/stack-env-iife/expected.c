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

static int32_t _closure_1_fn(_closure_1_env *env, int32_t v) {
    return (int32_t)((uint32_t)v + (uint32_t)env->_outer->k);
}

void probe(void) {
    _nested_0_env *env = tsc_malloc(sizeof(_nested_0_env));
    *env = (_nested_0_env){._hdr = {._refcount = 1, ._destroy = _nested_0_env_destroy}};
    env->k = 10;
    const int32_t five = 5;
    (void)printf("a0=%u\n", (unsigned)tsc_debug_total_allocs());
    tsc_env_retain(env);
    _closure_1_env _iife_env_1 = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, ._outer = env};
    const int32_t r = ((int32_t (*)(void *, int32_t))_closure_1_fn)(&_iife_env_1, five);
    _closure_1_destroy(&_iife_env_1);
    (void)printf("a1=%u\n", (unsigned)tsc_debug_total_allocs());
    tsc_out_i32(r);
    tsc_out_ch('\n');
    tsc_env_release(env);
}

int main(void) {
    TSC_INIT();
    probe();
    return 0;
}
