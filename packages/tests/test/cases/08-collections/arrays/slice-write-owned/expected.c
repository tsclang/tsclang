#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

#define tsc_array_set_checked_i32(arr, idx, val) do { \
    Array_i32 *_a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ > _a_->length || (size_t)_i_ >= _a_->capacity) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds for write (length %u, capacity %u)\n", _i_, (unsigned)_a_->length, (unsigned)_a_->capacity); exit(1); } \
    int32_t _v_ = (val); \
    if ((size_t)_i_ < _a_->length) { } \
    _a_->data[_i_] = _v_; \
    if ((size_t)_i_ == _a_->length) _a_->length++; \
} while(0)

void _tsc_main(void) {
    int32_t _lit_0[] = {1, 2, 3};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(int32_t));
    Array_i32 a = {.data = _d_1, .length = 3, .capacity = 3};
    Array_i32 b = tsc_array_slice_i32(a, 1, (int32_t)a.length);
    { int32_t _tsc_tmp = 9; tsc_array_set_checked_i32(&b, 0, _tsc_tmp); }
    tsc_out_i32(b.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[1]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&b);
    tsc_array_free_i32(&a);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
