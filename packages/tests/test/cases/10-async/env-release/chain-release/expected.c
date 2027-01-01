#include "runtime.h"

typedef struct { tsc_env_hdr _hdr; int32_t a; int32_t b; } _nested_0_env;

static void _nested_0_env_destroy(void *_env) {
    _nested_0_env *env = (_nested_0_env *)_env;
}

typedef struct { tsc_env_hdr _hdr; _nested_0_env *_outer; } _closure_1_env;

static void _closure_1_destroy(void *_env) {
    _closure_1_env *env = (_closure_1_env *)_env;
    tsc_env_release(env->_outer);
}

static int32_t _closure_1_fn(_closure_1_env *env, int32_t v) {
    return (int32_t)((uint32_t)v + (uint32_t)env->_outer->a);
}

static _closure_1_env *_tsc_cb_env_1;
static int32_t _closure_1_adapter(int32_t _p0) {
    return _closure_1_fn(_tsc_cb_env_1, _p0);
}

typedef struct { tsc_env_hdr _hdr; _nested_0_env *_outer; } _closure_2_env;

static void _closure_2_destroy(void *_env) {
    _closure_2_env *env = (_closure_2_env *)_env;
    tsc_env_release(env->_outer);
}

static int32_t _closure_2_fn(_closure_2_env *env, int32_t v) {
    return (int32_t)((uint32_t)v + (uint32_t)env->_outer->b);
}

static _closure_2_env *_tsc_cb_env_2;
static int32_t _closure_2_adapter(int32_t _p0) {
    return _closure_2_fn(_tsc_cb_env_2, _p0);
}

typedef struct { bool _done; int32_t _result; bool _ok; int32_t _error; } Promise_i32;

void probe(void) {
    _nested_0_env *env = tsc_malloc(sizeof(_nested_0_env));
    *env = (_nested_0_env){._hdr = {._refcount = 1, ._destroy = _nested_0_env_destroy}};
    env->a = 1;
    env->b = 2;
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_heap());
    Promise_i32 p0 = { ._done = true, ._result = (int32_t)5, ._ok = true };
    tsc_env_retain(env);
    _closure_1_env *_cb_env_1 = tsc_malloc(sizeof(_closure_1_env));
    *_cb_env_1 = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, ._outer = env};
    _tsc_cb_env_1 = _cb_env_1;
    int32_t _then_0 = _closure_1_adapter(p0._result);
    const Promise_i32 p1 = (Promise_i32){._done = true, ._result = _then_0, ._ok = true};
    tsc_env_release(_tsc_cb_env_1);
    tsc_env_retain(env);
    _closure_2_env *_cb_env_2 = tsc_malloc(sizeof(_closure_2_env));
    *_cb_env_2 = (_closure_2_env){._hdr = {._refcount = 1, ._destroy = _closure_2_destroy}, ._outer = env};
    _tsc_cb_env_2 = _cb_env_2;
    int32_t _then_1 = _closure_2_adapter(p1._result);
    const Promise_i32 p2 = (Promise_i32){._done = true, ._result = _then_1, ._ok = true};
    tsc_env_release(_tsc_cb_env_2);
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_heap());
    tsc_out_i32(p2._result);
    tsc_out_ch('\n');
    tsc_env_release(env);
}

int main(void) {
    TSC_INIT();
    probe();
    (void)printf("end=%u\n", (unsigned)tsc_debug_live_heap());
    return 0;
}
