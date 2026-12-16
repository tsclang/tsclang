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

static Array_string tags = {.data = NULL, .length = 0, .capacity = 0};

void fill_i32_string(int32_t i, String s) {
    { String _tsc_tmp = tsc_string_concat(STR_LIT("tag: "), s); tsc_array_set_checked_string(&tags, i, _tsc_tmp); }
}

void _tsc_main(void) {
    fill_i32_string(0, STR_LIT("x"));
    tsc_out_string(tags.data[0]);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT(""), STR_LIT(""), STR_LIT("")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_1, _lit_0, 3 * sizeof(String));
    tags = (Array_string){.data = _d_1, .length = 3, .capacity = 3};
    _tsc_main();
    return 0;
}
