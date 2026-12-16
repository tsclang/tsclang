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

String mk_string(String s) {
    return tsc_string_concat(s, STR_LIT("!"));
}

void probe(void) {
    Array_string arr = tsc_array_create_string(4);
    { String _tsc_tmp = mk_string(STR_LIT("a")); tsc_array_set_checked_string(&arr, 0, _tsc_tmp); }
    { String _tsc_tmp = mk_string(STR_LIT("b")); tsc_array_set_checked_string(&arr, 1, _tsc_tmp); }
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    tsc_out_string(arr.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(arr.data[1]);
    tsc_out_ch('\n');
    tsc_array_free_string(&arr);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    probe();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
