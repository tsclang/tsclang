#include "runtime.h"

typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

static Array_f64 arr;
#define tsc_array_set_checked_f64(arr, idx, val) do { \
    Array_f64 *_a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ > _a_->length || (size_t)_i_ >= _a_->capacity) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds for write (length %u, capacity %u)\n", _i_, (unsigned)_a_->length, (unsigned)_a_->capacity); exit(1); } \
    double _v_ = (val); \
    if ((size_t)_i_ < _a_->length) { } \
    _a_->data[_i_] = _v_; \
    if ((size_t)_i_ == _a_->length) _a_->length++; \
} while(0)

static void _lambda_0_void(void *_env) {
    { double _tsc_tmp = 9; tsc_array_set_checked_f64(&arr, 0, _tsc_tmp); }
}

static Array_f64 arr = {0};

int main(void) {
    TSC_INIT();
    double _lit_0[] = {1, 2, 3};
    double *_d_1 = (double*)_tsc_arr_data_alloc(3 * sizeof(double));
    memcpy(_d_1, _lit_0, 3 * sizeof(double));
    arr = (Array_f64){.data = _d_1, .length = 3, .capacity = 3};
    tsc_closure fn = {.env = NULL, .fn = (void*)_lambda_0_void};
    ((void (*)(void *))fn.fn)(fn.env);
    tsc_out_f64((double)(arr.data[0]));
    tsc_out_ch('\n');
    tsc_out_f64((double)(arr.data[1]));
    tsc_out_ch('\n');
    tsc_out_f64((double)(arr.data[2]));
    tsc_out_ch('\n');
    return 0;
}
