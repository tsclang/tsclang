#include "runtime.h"
#include <stdio.h>
#include <stdlib.h>

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;
typedef struct { double *data; size_t length; size_t capacity; } Array_f64;

int main(void) {
    TSC_INIT();
    int32_t _lit_0[] = {3, 1, 7, 4};
    Array_i32 arr_i32 = {.data = _lit_0, .length = 4, .capacity = 4};
    if (arr_i32.length == 0) { fprintf(stderr, "panic[E407]: Math.min: empty array\n"); abort(); }
    int32_t _min_1 = arr_i32.data[0];
    for (size_t _i_2 = 1; _i_2 < arr_i32.length; _i_2++) {
        if (arr_i32.data[_i_2] < _min_1) _min_1 = arr_i32.data[_i_2];
    }
    tsc_out_i32(_min_1);
    tsc_out_ch('\n');
    if (arr_i32.length == 0) { fprintf(stderr, "panic[E407]: Math.max: empty array\n"); abort(); }
    int32_t _max_3 = arr_i32.data[0];
    for (size_t _i_4 = 1; _i_4 < arr_i32.length; _i_4++) {
        if (arr_i32.data[_i_4] > _max_3) _max_3 = arr_i32.data[_i_4];
    }
    tsc_out_i32(_max_3);
    tsc_out_ch('\n');
    double _lit_5[] = {3.0, 1.0, 7.0, 4.0};
    Array_f64 arr_f64 = {.data = _lit_5, .length = 4, .capacity = 4};
    if (arr_f64.length == 0) { fprintf(stderr, "panic[E407]: Math.min: empty array\n"); abort(); }
    double _min_6 = arr_f64.data[0];
    for (size_t _i_7 = 1; _i_7 < arr_f64.length; _i_7++) {
        if (arr_f64.data[_i_7] < _min_6) _min_6 = arr_f64.data[_i_7];
    }
    tsc_out_f64((double)(_min_6));
    tsc_out_ch('\n');
    if (arr_f64.length == 0) { fprintf(stderr, "panic[E407]: Math.max: empty array\n"); abort(); }
    double _max_8 = arr_f64.data[0];
    for (size_t _i_9 = 1; _i_9 < arr_f64.length; _i_9++) {
        if (arr_f64.data[_i_9] > _max_8) _max_8 = arr_f64.data[_i_9];
    }
    tsc_out_f64((double)(_max_8));
    tsc_out_ch('\n');
    return 0;
}
