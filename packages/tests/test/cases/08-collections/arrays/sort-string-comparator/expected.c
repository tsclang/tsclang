#include "runtime.h"

static size_t _lambda_0_usize(void *_env, String *a, String *b) {
    return a->length - b->length;
}

static size_t _lambda_0_usize_adapter(String * _p0, String * _p1) {
    return _lambda_0_usize(((void *)0), _p0, _p1);
}

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("banana"), STR_LIT("fig"), STR_LIT("apple")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_1, _lit_0, 3 * sizeof(String));
    Array_string arr = {.data = _d_1, .length = 3, .capacity = 3};
    tsc_array_sort_string(&arr, _lambda_0_usize_adapter);
    tsc_out_string(arr.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(arr.data[1]);
    tsc_out_ch('\n');
    tsc_out_string(arr.data[2]);
    tsc_out_ch('\n');
    tsc_array_free_string(&arr);
    return 0;
}
