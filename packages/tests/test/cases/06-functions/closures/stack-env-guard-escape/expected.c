#include "runtime.h"

typedef struct { tsc_closure *data; size_t length; size_t capacity; } Array_tsc_closure;
typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

#define tsc_array_free_tsc_closure(arr) do { Array_tsc_closure *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) tsc_env_release(_a_->data[_i_].env); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_tsc_closure(arr, ...) do { Array_tsc_closure *_a_ = (arr); tsc_closure _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (tsc_closure*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(tsc_closure)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)
static Array_tsc_closure fns;

typedef struct { tsc_env_hdr _hdr; int32_t hits; } _nested_0_env;

static void _nested_0_env_destroy(void *_env) {
    _nested_0_env *env = (_nested_0_env *)_env;
}

typedef struct { tsc_env_hdr _hdr; _nested_0_env *_outer; } _closure_1_env;

static void _closure_1_destroy(void *_env) {
    _closure_1_env *env = (_closure_1_env *)_env;
    tsc_env_release(env->_outer);
}

typedef struct { tsc_env_hdr _hdr; _closure_1_env *_outer; } _closure_3_env;

static void _closure_3_destroy(void *_env) {
    _closure_3_env *env = (_closure_3_env *)_env;
    tsc_env_release(env->_outer);
}

static int32_t _closure_3_fn(_closure_3_env *env) {
    return env->_outer->_outer->hits;
}

static void _closure_1_fn(_closure_1_env *env, int32_t x) {
    env->_outer->hits = (int32_t)((uint32_t)env->_outer->hits + (uint32_t)x);
    tsc_env_retain(env);
    _closure_3_env *_lambda_env_3 = tsc_malloc(sizeof(_closure_3_env));
    *_lambda_env_3 = (_closure_3_env){._hdr = {._refcount = 1, ._destroy = _closure_3_destroy}, ._outer = env};
    tsc_array_push_tsc_closure(&fns, (tsc_closure){.env = _lambda_env_3, .fn = (void*)_closure_3_fn});
}

static _closure_1_env *_tsc_cb_env_3;
static void _closure_1_adapter(int32_t _p0) {
    _closure_1_fn(_tsc_cb_env_3, _p0);
}

static Array_tsc_closure fns = {0};

void probe(void) {
    _nested_0_env *env = tsc_malloc(sizeof(_nested_0_env));
    *env = (_nested_0_env){._hdr = {._refcount = 1, ._destroy = _nested_0_env_destroy}};
    env->hits = 0;
    int32_t _lit_0[] = {1, 2};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 2 * sizeof(int32_t));
    Array_i32 xs = {.data = _d_1, .length = 2, .capacity = 2};
    (void)printf("a0=%u\n", (unsigned)tsc_debug_total_allocs());
    tsc_env_retain(env);
    _closure_1_env *_cb_env_3 = tsc_malloc(sizeof(_closure_1_env));
    *_cb_env_3 = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, ._outer = env};
    _tsc_cb_env_3 = _cb_env_3;
    tsc_array_foreach_i32(xs, _closure_1_adapter);
    tsc_env_release(_tsc_cb_env_3);
    (void)printf("a1=%u\n", (unsigned)tsc_debug_total_allocs());
    tsc_out_i32(((int32_t (*)(void *))fns.data[0].fn)(fns.data[0].env));
    tsc_out_ch('\n');
    tsc_out_i32(((int32_t (*)(void *))fns.data[1].fn)(fns.data[1].env));
    tsc_out_ch('\n');
    tsc_array_free_i32(&xs);
    tsc_env_release(env);
}

int main(void) {
    TSC_INIT();
    probe();
    return 0;
}
