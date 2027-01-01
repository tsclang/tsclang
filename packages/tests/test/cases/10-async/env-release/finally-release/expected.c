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

static void _closure_1_fn(_closure_1_env *env) {
    env->_outer->hits = (int32_t)((uint32_t)env->_outer->hits + (uint32_t)1);
}

static _closure_1_env *_tsc_cb_env_1;
static void _closure_1_adapter(void) {
    _closure_1_fn(_tsc_cb_env_1);
}

typedef struct { bool _done; int32_t _result; bool _ok; int32_t _error; } Promise_i32;

void probe(void) {
    _nested_0_env *env = tsc_malloc(sizeof(_nested_0_env));
    *env = (_nested_0_env){._hdr = {._refcount = 1, ._destroy = _nested_0_env_destroy}};
    env->hits = 0;
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_heap());
    const Promise_i32 p = { ._done = true, ._result = 42, ._ok = true };
    tsc_env_retain(env);
    _closure_1_env *_cb_env_1 = tsc_malloc(sizeof(_closure_1_env));
    *_cb_env_1 = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, ._outer = env};
    _tsc_cb_env_1 = _cb_env_1;
    _closure_1_adapter();
    const Promise_i32 p2 = p;
    tsc_env_release(_tsc_cb_env_1);
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_heap());
    tsc_out_i32(p2._result);
    tsc_out_ch('\n');
    tsc_out_i32(env->hits);
    tsc_out_ch('\n');
    tsc_env_release(env);
}

int main(void) {
    TSC_INIT();
    probe();
    (void)printf("end=%u\n", (unsigned)tsc_debug_live_heap());
    return 0;
}
