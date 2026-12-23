#include "runtime.h"

#define tsc_array_set_checked_string(arr, idx, val) do { \
    Array_string *_a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ > _a_->length || (size_t)_i_ >= _a_->capacity) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds for write (length %u, capacity %u)\n", _i_, (unsigned)_a_->length, (unsigned)_a_->capacity); exit(1); } \
    String _v_ = (val); \
    if ((size_t)_i_ < _a_->length) { tsc_string_release(_a_->data[_i_]); } \
    _a_->data[_i_] = _v_; \
    if ((size_t)_i_ == _a_->length) _a_->length++; \
} while(0)

String writeAt_Array_string_i32(Array_string a, int32_t i) {
    { String _tsc_tmp = STR_LIT("z"); tsc_array_set_checked_string(&a, i, _tsc_tmp); }
    tsc_string_retain(a.data[i]);
    String _ret_0 = a.data[i];
    tsc_array_free_string(&a);
    return _ret_0;
}

int main(void) {
    TSC_INIT();
    String _lit_1[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c")};
    String *_d_2 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_2, _lit_1, 3 * sizeof(String));
    Array_string arr = {.data = _d_2, .length = 3, .capacity = 3};
    tsc_out_string(writeAt_Array_string_i32(arr, 1));
    tsc_out_ch('\n');
    arr = (Array_string){0};
    tsc_array_free_string(&arr);
    return 0;
}
