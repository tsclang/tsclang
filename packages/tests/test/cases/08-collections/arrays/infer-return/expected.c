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

Array_i32 makeArr(void) {
    return tsc_array_create_i32(3);
}

int main(void) {
    TSC_INIT();
    Array_i32 a = makeArr();
    { int32_t _tsc_tmp = 42; tsc_array_set_checked_i32(&a, 0, _tsc_tmp); }
    { int32_t _tsc_tmp = 7; tsc_array_set_checked_i32(&a, 1, _tsc_tmp); }
    { int32_t _tsc_tmp = 99; tsc_array_set_checked_i32(&a, 2, _tsc_tmp); }
    tsc_out_i32(a.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[1]);
    tsc_out_ch('\n');
    tsc_out_i32(a.data[2]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&a);
    return 0;
}
