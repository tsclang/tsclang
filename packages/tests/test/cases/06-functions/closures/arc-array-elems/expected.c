#include "runtime.h"

typedef struct { tsc_closure *data; size_t length; size_t capacity; } Array_tsc_closure;

#define tsc_array_free_tsc_closure(arr) do { Array_tsc_closure *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) tsc_env_release(_a_->data[_i_].env); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_tsc_closure(arr, ...) do { Array_tsc_closure *_a_ = (arr); tsc_closure _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (tsc_closure*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(tsc_closure)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

typedef struct { tsc_env_hdr _hdr; double n; } _closure_1_env;

static void _closure_1_destroy(void *_env) {
    _closure_1_env *env = (_closure_1_env *)_env;
}

static double _closure_1_fn(_closure_1_env *env) {
    env->n = env->n + 1;
    return env->n;
}

tsc_closure makeCounter_f64(double start) {
    double n = start;
    _closure_1_env *_lambda_env_1 = tsc_malloc(sizeof(_closure_1_env));
    *_lambda_env_1 = (_closure_1_env){._hdr = {._refcount = 1, ._destroy = _closure_1_destroy}, .n = n};
    return (tsc_closure){.env = _lambda_env_1, .fn = (void*)_closure_1_fn};
}

int main(void) {
    TSC_INIT();
    tsc_closure first = makeCounter_f64(1);
    tsc_closure _lit_0[] = {first, makeCounter_f64(10)};
    tsc_closure *_d_1 = (tsc_closure*)_tsc_arr_data_alloc(2 * sizeof(tsc_closure));
    memcpy(_d_1, _lit_0, 2 * sizeof(tsc_closure));
    const Array_tsc_closure fns = {.data = _d_1, .length = 2, .capacity = 2};
    tsc_env_retain(fns.data[0].env);
    ((double (*)(void *))fns.data[0].fn)(fns.data[0].env);
    tsc_out_f64((double)(((double (*)(void *))fns.data[0].fn)(fns.data[0].env)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(((double (*)(void *))fns.data[1].fn)(fns.data[1].env)));
    tsc_out_ch('\n');
    tsc_out_f64((double)(((double (*)(void *))first.fn)(first.env)));
    tsc_out_ch('\n');
    tsc_array_free_tsc_closure(&fns);
    tsc_env_release(first.env);
    return 0;
}
