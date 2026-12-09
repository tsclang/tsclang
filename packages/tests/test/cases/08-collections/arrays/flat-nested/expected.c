#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { Array_i32 *data; size_t length; size_t capacity; } Array_Array_i32;

static inline void tsc_array_free_Array_i32(Array_Array_i32 *_arr_) { if (_arr_->data) { for (size_t _i_ = 0; _i_ < _arr_->length; _i_++) tsc_array_free_i32(&_arr_->data[_i_]); if (_arr_->capacity > 0) _tsc_arr_data_free(_arr_->data); } _arr_->data = NULL; _arr_->length = 0; _arr_->capacity = 0; }

int main(void) {
    TSC_INIT();
    int32_t _lit_1[] = {1, 2};
    int32_t *_d_2 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_2, _lit_1, 2 * sizeof(int32_t));
    Array_i32 _arrlit_3 = {.data = _d_2, .length = 2, .capacity = 2};
    int32_t _lit_5[] = {3, 4, 5};
    int32_t *_d_6 = (int32_t*)_tsc_arr_data_alloc(3 * sizeof(int32_t));
    memcpy(_d_6, _lit_5, 3 * sizeof(int32_t));
    Array_i32 _arrlit_7 = {.data = _d_6, .length = 3, .capacity = 3};
    int32_t _lit_9[] = {6};
    int32_t *_d_10 = (int32_t*)_tsc_arr_data_alloc(1 * sizeof(int32_t));
    memcpy(_d_10, _lit_9, 1 * sizeof(int32_t));
    Array_i32 _arrlit_11 = {.data = _d_10, .length = 1, .capacity = 1};
    Array_i32 _lit_12[] = {_arrlit_3, _arrlit_7, _arrlit_11};
    Array_i32 *_d_13 = (Array_i32*)_tsc_arr_data_alloc(3 * sizeof(Array_i32));
    memcpy(_d_13, _lit_12, 3 * sizeof(Array_i32));
    Array_Array_i32 arr = {.data = _d_13, .length = 3, .capacity = 3};
    Array_i32 flat = tsc_array_flat_Array_i32(arr);
    tsc_out_u64((uint64_t)flat.length);
    tsc_out_ch('\n');
    tsc_out_i32(flat.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(flat.data[4]);
    tsc_out_ch('\n');
    tsc_array_free_i32(&flat);
    tsc_array_free_Array_i32(&arr);
    return 0;
}
