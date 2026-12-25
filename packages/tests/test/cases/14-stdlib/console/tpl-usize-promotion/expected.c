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

int main(void) {
    TSC_INIT();
    Array_i32 s = tsc_array_create_i32(3);
    { int32_t _tsc_tmp = 7; tsc_array_set_checked_i32(&s, 0, _tsc_tmp); }
    String _tmp_0 = tsc_string_format("len=%llu", (unsigned long long)s.data[0] + s.length);
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
    String _tmp_1 = tsc_string_format("n=%llu", (unsigned long long)s.length);
    tsc_out_string(_tmp_1);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_1);
    tsc_array_free_i32(&s);
    return 0;
}
