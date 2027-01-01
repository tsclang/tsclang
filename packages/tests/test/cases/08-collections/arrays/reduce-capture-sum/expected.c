#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

typedef struct { tsc_env_hdr _hdr; int32_t factor; } _nested_0_env;

static void _nested_0_env_destroy(void *_env) {
    _nested_0_env *env = (_nested_0_env *)_env;
}

typedef struct { tsc_env_hdr _hdr; _nested_0_env *_outer; } _closure_1_env;

static void _closure_1_destroy(void *_env) {
    _closure_1_env *env = (_closure_1_env *)_env;
    tsc_env_release(env->_outer);
}

static double _closure_1_fn(_closure_1_env *env, double acc, int32_t x) {
    return acc + (int32_t)((uint32_t)x * (uint32_t)env->_outer->factor);
}

static _closure_1_env *_tsc_cb_env_1;
static double _closure_1_adapter(double _p0, int32_t _p1) {
    return _closure_1_fn(_tsc_cb_env_1, _p0, _p1);
}

int32_t sumScaled_Array_i32_i32(Array_i32 items, int32_t factor) {
    _nested_0_env *env = tsc_malloc(sizeof(_nested_0_env));
    *env = (_nested_0_env){._hdr = {._refcount = 1, ._destroy = _nested_0_env_destroy}};
    env->factor = factor;
    tsc_env_retain(env);
    _closure_1_env *_cb_env_1 = tsc_malloc(sizeof(_closure_1_env));
    *_cb_env_1 = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, ._outer = env};
    _tsc_cb_env_1 = _cb_env_1;
    double _ret_0 = tsc_array_reduce_i32_f64(items, _closure_1_adapter, 0);
    tsc_env_release(_tsc_cb_env_1);
    tsc_env_release(env);
    tsc_array_free_i32(&items);
    return _ret_0;
}

int main(void) {
    TSC_INIT();
    int32_t _lit_1[] = {1, 2, 3, 4};
    int32_t *_d_2 = (int32_t*)_tsc_arr_data_alloc(4 * sizeof(int32_t));
    memcpy(_d_2, _lit_1, 4 * sizeof(int32_t));
    Array_i32 arr = {.data = _d_2, .length = 4, .capacity = 4};
    int32_t result = sumScaled_Array_i32_i32(arr, 10);
    arr = (Array_i32){0};
    tsc_out_i32(result);
    tsc_out_ch('\n');
    tsc_array_free_i32(&arr);
    return 0;
}
