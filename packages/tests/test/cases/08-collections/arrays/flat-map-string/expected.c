#include "runtime.h"

static Array_string _lambda_0_Array_string(void *_env, String *s) {
    String *_arr_data_2 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    _arr_data_2[0] = (*s);
    _arr_data_2[1] = (*s);
    return (Array_string){.data = _arr_data_2, .length = 2, .capacity = 2};
}

static Array_string _lambda_0_Array_string_adapter(String * _p0) {
    return _lambda_0_Array_string(((void *)0), _p0);
}

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("hi"), STR_LIT("yo")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_1, _lit_0, 2 * sizeof(String));
    Array_string arr = {.data = _d_1, .length = 2, .capacity = 2};
    Array_string arr2 = tsc_array_flat_map_string_string(arr, _lambda_0_Array_string_adapter);
    tsc_out_u64((uint64_t)arr2.length);
    tsc_out_ch('\n');
    tsc_out_string(arr2.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(arr2.data[1]);
    tsc_out_ch('\n');
    tsc_array_free_string(&arr2);
    tsc_array_free_string(&arr);
    return 0;
}
