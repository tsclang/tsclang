#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { Array_i32 *data; size_t length; size_t capacity; } Array_Array_i32;
typedef struct { Array_Array_i32 *data; size_t length; size_t capacity; } Array_Array_Array_i32;

static inline void tsc_array_free_Array_i32(Array_Array_i32 *_arr_) { if (_arr_->data) { for (size_t _i_ = 0; _i_ < _arr_->length; _i_++) tsc_array_free_i32(&_arr_->data[_i_]); if (_arr_->capacity > 0) _tsc_arr_data_free(_arr_->data); } _arr_->data = NULL; _arr_->length = 0; _arr_->capacity = 0; }
static inline void tsc_array_free_Array_Array_i32(Array_Array_Array_i32 *_arr_) { if (_arr_->data) { for (size_t _i_ = 0; _i_ < _arr_->length; _i_++) tsc_array_free_Array_i32(&_arr_->data[_i_]); if (_arr_->capacity > 0) _tsc_arr_data_free(_arr_->data); } _arr_->data = NULL; _arr_->length = 0; _arr_->capacity = 0; }

void run(void) {
    int32_t _lit_2[] = {1, 2};
    int32_t *_d_3 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_3, _lit_2, 2 * sizeof(int32_t));
    Array_i32 _arrlit_4 = {.data = _d_3, .length = 2, .capacity = 2};
    Array_i32 _lit_5[] = {_arrlit_4};
    Array_i32 *_d_6 = (Array_i32*)_tsc_arr_data_alloc(1 * sizeof(Array_i32));
    memcpy(_d_6, _lit_5, 1 * sizeof(Array_i32));
    Array_Array_i32 _arrlit_7 = {.data = _d_6, .length = 1, .capacity = 1};
    int32_t _lit_10[] = {3, 4};
    int32_t *_d_11 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_11, _lit_10, 2 * sizeof(int32_t));
    Array_i32 _arrlit_12 = {.data = _d_11, .length = 2, .capacity = 2};
    int32_t _lit_14[] = {5, 6};
    int32_t *_d_15 = (int32_t*)_tsc_arr_data_alloc(2 * sizeof(int32_t));
    memcpy(_d_15, _lit_14, 2 * sizeof(int32_t));
    Array_i32 _arrlit_16 = {.data = _d_15, .length = 2, .capacity = 2};
    Array_i32 _lit_17[] = {_arrlit_12, _arrlit_16};
    Array_i32 *_d_18 = (Array_i32*)_tsc_arr_data_alloc(2 * sizeof(Array_i32));
    memcpy(_d_18, _lit_17, 2 * sizeof(Array_i32));
    Array_Array_i32 _arrlit_19 = {.data = _d_18, .length = 2, .capacity = 2};
    Array_Array_i32 _lit_20[] = {_arrlit_7, _arrlit_19};
    Array_Array_i32 *_d_21 = (Array_Array_i32*)_tsc_arr_data_alloc(2 * sizeof(Array_Array_i32));
    memcpy(_d_21, _lit_20, 2 * sizeof(Array_Array_i32));
    Array_Array_Array_i32 m = {.data = _d_21, .length = 2, .capacity = 2};
    tsc_array_push_i32(&m.data[0].data[0], 7);
    tsc_array_push_i32(&m.data[1].data[1], 8);
    tsc_out_i32(m.data[0].data[0].data[2]);
    tsc_out_ch('\n');
    tsc_out_i32(m.data[1].data[0].data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(m.data[1].data[1].data[2]);
    tsc_out_ch('\n');
    tsc_array_free_Array_Array_i32(&m);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_array_buffers());
    run();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_array_buffers());
    return 0;
}
