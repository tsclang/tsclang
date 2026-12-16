#include "runtime.h"

#define tsc_array_create_string(cap) ({ size_t _c_ = (size_t)(cap); String *_d_ = (String*)_tsc_arr_data_alloc(_c_ * sizeof(String)); (Array_string){ .data = _d_, .length = 0, .capacity = _c_ }; })
#define tsc_array_set_checked_string(arr, idx, val) do { \
    Array_string *_a_ = (arr); int32_t _i_ = (idx); \
    if (_i_ < 0 || (size_t)_i_ > _a_->length || (size_t)_i_ >= _a_->capacity) { \
        fprintf(stderr, "panic[E405]: array index %d out of bounds for write (length %u, capacity %u)\n", _i_, (unsigned)_a_->length, (unsigned)_a_->capacity); exit(1); } \
    String _v_ = (val); \
    if ((size_t)_i_ < _a_->length) { tsc_string_release(_a_->data[_i_]); } \
    _a_->data[_i_] = _v_; \
    if ((size_t)_i_ == _a_->length) _a_->length++; \
} while(0)

void use(void) {
    Array_string arr = tsc_array_create_string(0);
    tsc_array_push_string(&arr, STR_LIT("x"));
    { String _tsc_tmp = tsc_string_concat(STR_LIT("a"), STR_LIT("b")); tsc_array_set_checked_string(&arr, 0, _tsc_tmp); }
    tsc_out_string(arr.data[0]);
    tsc_out_ch('\n');
    tsc_array_free_string(&arr);
}

int main(void) {
    TSC_INIT();
    use();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
