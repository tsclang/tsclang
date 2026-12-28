#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { Array_i32 *data; size_t length; size_t capacity; } Array_Array_i32;
typedef struct { Array_Array_i32 *data; size_t length; size_t capacity; } Array_Array_Array_i32;
typedef struct { Array_Array_Array_i32 *data; size_t length; size_t capacity; } Array_Array_Array_Array_i32;

static inline void tsc_array_free_Array_i32(Array_Array_i32 *_arr_) { if (_arr_->data) { for (size_t _i_ = 0; _i_ < _arr_->length; _i_++) tsc_array_free_i32(&_arr_->data[_i_]); if (_arr_->capacity > 0) _tsc_arr_data_free(_arr_->data); } _arr_->data = NULL; _arr_->length = 0; _arr_->capacity = 0; }
static inline void tsc_array_free_Array_Array_i32(Array_Array_Array_i32 *_arr_) { if (_arr_->data) { for (size_t _i_ = 0; _i_ < _arr_->length; _i_++) tsc_array_free_Array_i32(&_arr_->data[_i_]); if (_arr_->capacity > 0) _tsc_arr_data_free(_arr_->data); } _arr_->data = NULL; _arr_->length = 0; _arr_->capacity = 0; }
static inline void tsc_array_free_Array_Array_Array_i32(Array_Array_Array_Array_i32 *_arr_) { if (_arr_->data) { for (size_t _i_ = 0; _i_ < _arr_->length; _i_++) tsc_array_free_Array_Array_i32(&_arr_->data[_i_]); if (_arr_->capacity > 0) _tsc_arr_data_free(_arr_->data); } _arr_->data = NULL; _arr_->length = 0; _arr_->capacity = 0; }

int main(void) {
    TSC_INIT();
    int32_t _lit_3[] = {1};
    int32_t *_d_4 = (int32_t*)_tsc_arr_data_alloc(1 * sizeof(int32_t));
    memcpy(_d_4, _lit_3, 1 * sizeof(int32_t));
    Array_i32 _arrlit_5 = {.data = _d_4, .length = 1, .capacity = 1};
    Array_i32 _lit_6[] = {_arrlit_5};
    Array_i32 *_d_7 = (Array_i32*)_tsc_arr_data_alloc(1 * sizeof(Array_i32));
    memcpy(_d_7, _lit_6, 1 * sizeof(Array_i32));
    Array_Array_i32 _arrlit_8 = {.data = _d_7, .length = 1, .capacity = 1};
    Array_Array_i32 _lit_9[] = {_arrlit_8};
    Array_Array_i32 *_d_10 = (Array_Array_i32*)_tsc_arr_data_alloc(1 * sizeof(Array_Array_i32));
    memcpy(_d_10, _lit_9, 1 * sizeof(Array_Array_i32));
    Array_Array_Array_i32 _arrlit_11 = {.data = _d_10, .length = 1, .capacity = 1};
    Array_Array_Array_i32 _lit_12[] = {_arrlit_11};
    Array_Array_Array_i32 *_d_13 = (Array_Array_Array_i32*)_tsc_arr_data_alloc(1 * sizeof(Array_Array_Array_i32));
    memcpy(_d_13, _lit_12, 1 * sizeof(Array_Array_Array_i32));
    Array_Array_Array_Array_i32 deep = {.data = _d_13, .length = 1, .capacity = 1};
    tsc_out_str(deep.length > 0 ? "[ " : "[");
    for (size_t _p_i14 = 0; _p_i14 < deep.length; _p_i14++) {
        if (_p_i14 > 0) { tsc_out_str(", "); }
        tsc_out_str(deep.data[_p_i14].length > 0 ? "[ " : "[");
        for (size_t _p_i15 = 0; _p_i15 < deep.data[_p_i14].length; _p_i15++) {
            if (_p_i15 > 0) { tsc_out_str(", "); }
            tsc_out_str(deep.data[_p_i14].data[_p_i15].length > 0 ? "[ " : "[");
            for (size_t _p_i16 = 0; _p_i16 < deep.data[_p_i14].data[_p_i15].length; _p_i16++) {
                if (_p_i16 > 0) { tsc_out_str(", "); }
                tsc_out_str("[Array]");
            }
            tsc_out_str(deep.data[_p_i14].data[_p_i15].length > 0 ? " ]" : "]");
        }
        tsc_out_str(deep.data[_p_i14].length > 0 ? " ]" : "]");
    }
    tsc_out_str(deep.length > 0 ? " ]" : "]");
    tsc_out_ch('\n');
    tsc_array_free_Array_Array_Array_i32(&deep);
    return 0;
}
