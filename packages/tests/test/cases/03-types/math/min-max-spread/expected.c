#include "runtime.h"
#include <stdio.h>
#include <stdlib.h>

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {3, 1, 7, 4};
    int32_t *_d_1 = (int32_t*)_tsc_arr_data_alloc(4 * sizeof(int32_t));
    memcpy(_d_1, _lit_0, 4 * sizeof(int32_t));
    Array_i32 arr_i32 = {.data = _d_1, .length = 4, .capacity = 4};
    if (arr_i32.length == 0) { fprintf(stderr, "panic[E407]: Math.min: empty array\n"); abort(); }
    int32_t _min_2 = arr_i32.data[0];
    for (size_t _i_3 = 1; _i_3 < arr_i32.length; _i_3++) {
        if (arr_i32.data[_i_3] < _min_2) _min_2 = arr_i32.data[_i_3];
    }
    tsc_out_i32(_min_2);
    tsc_out_ch('\n');
    if (arr_i32.length == 0) { fprintf(stderr, "panic[E407]: Math.max: empty array\n"); abort(); }
    int32_t _max_4 = arr_i32.data[0];
    for (size_t _i_5 = 1; _i_5 < arr_i32.length; _i_5++) {
        if (arr_i32.data[_i_5] > _max_4) _max_4 = arr_i32.data[_i_5];
    }
    tsc_out_i32(_max_4);
    tsc_out_ch('\n');
    double _lit_6[] = {3.0, 1.0, 7.0, 4.0};
    double *_d_7 = (double*)_tsc_arr_data_alloc(4 * sizeof(double));
    memcpy(_d_7, _lit_6, 4 * sizeof(double));
    Array_f64 arr_f64 = {.data = _d_7, .length = 4, .capacity = 4};
    if (arr_f64.length == 0) { fprintf(stderr, "panic[E407]: Math.min: empty array\n"); abort(); }
    double _min_8 = arr_f64.data[0];
    for (size_t _i_9 = 1; _i_9 < arr_f64.length; _i_9++) {
        if (arr_f64.data[_i_9] < _min_8) _min_8 = arr_f64.data[_i_9];
    }
    tsc_out_f64((double)(_min_8));
    tsc_out_ch('\n');
    if (arr_f64.length == 0) { fprintf(stderr, "panic[E407]: Math.max: empty array\n"); abort(); }
    double _max_10 = arr_f64.data[0];
    for (size_t _i_11 = 1; _i_11 < arr_f64.length; _i_11++) {
        if (arr_f64.data[_i_11] > _max_10) _max_10 = arr_f64.data[_i_11];
    }
    tsc_out_f64((double)(_max_10));
    tsc_out_ch('\n');
    tsc_array_free_f64(&arr_f64);
    tsc_array_free_i32(&arr_i32);
    return 0;
}
