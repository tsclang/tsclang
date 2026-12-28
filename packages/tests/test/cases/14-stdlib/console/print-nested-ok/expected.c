#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { Array_i32 *data; size_t length; size_t capacity; } Array_Array_i32;

static inline void tsc_array_free_Array_i32(Array_Array_i32 *_arr_) { if (_arr_->data) { for (size_t _i_ = 0; _i_ < _arr_->length; _i_++) tsc_array_free_i32(&_arr_->data[_i_]); if (_arr_->capacity > 0) _tsc_arr_data_free(_arr_->data); } _arr_->data = NULL; _arr_->length = 0; _arr_->capacity = 0; }

int main(void) {
    TSC_INIT();
    int32_t _lit_1[] = {1};
    int32_t *_d_2 = (int32_t*)_tsc_arr_data_alloc(1 * sizeof(int32_t));
    memcpy(_d_2, _lit_1, 1 * sizeof(int32_t));
    Array_i32 _arrlit_3 = {.data = _d_2, .length = 1, .capacity = 1};
    int32_t _lit_5[] = {2};
    int32_t *_d_6 = (int32_t*)_tsc_arr_data_alloc(1 * sizeof(int32_t));
    memcpy(_d_6, _lit_5, 1 * sizeof(int32_t));
    Array_i32 _arrlit_7 = {.data = _d_6, .length = 1, .capacity = 1};
    Array_i32 _lit_8[] = {_arrlit_3, _arrlit_7};
    Array_i32 *_d_9 = (Array_i32*)_tsc_arr_data_alloc(2 * sizeof(Array_i32));
    memcpy(_d_9, _lit_8, 2 * sizeof(Array_i32));
    Array_Array_i32 mid = {.data = _d_9, .length = 2, .capacity = 2};
    tsc_out_str(mid.length > 0 ? "[ " : "[");
    for (size_t _p_i10 = 0; _p_i10 < mid.length; _p_i10++) {
        if (_p_i10 > 0) { tsc_out_str(", "); }
        tsc_out_str(mid.data[_p_i10].length > 0 ? "[ " : "[");
        for (size_t _p_i11 = 0; _p_i11 < mid.data[_p_i10].length; _p_i11++) {
            if (_p_i11 > 0) { tsc_out_str(", "); }
            tsc_out_i32(mid.data[_p_i10].data[_p_i11]);
        }
        tsc_out_str(mid.data[_p_i10].length > 0 ? " ]" : "]");
    }
    tsc_out_str(mid.length > 0 ? " ]" : "]");
    tsc_out_ch('\n');
    tsc_array_free_Array_i32(&mid);
    return 0;
}
