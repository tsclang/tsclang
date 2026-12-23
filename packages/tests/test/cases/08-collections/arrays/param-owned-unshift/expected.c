#include "runtime.h"

int32_t grow2_Array_string(Array_string a) {
    tsc_array_unshift_string(&a, STR_LIT("z"));
    size_t _ret_0 = a.length;
    tsc_array_free_string(&a);
    return _ret_0;
}

int main(void) {
    TSC_INIT();
    String _lit_1[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c")};
    String *_d_2 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_2, _lit_1, 3 * sizeof(String));
    Array_string arr = {.data = _d_2, .length = 3, .capacity = 3};
    int32_t _chain_3 = grow2_Array_string(arr);
    String _tmp_4 = tsc_i32_to_string(_chain_3);
    tsc_out_string(_tmp_4);
    tsc_out_ch('\n');
    arr = (Array_string){0};
    tsc_string_release(_tmp_4);
    tsc_array_free_string(&arr);
    return 0;
}
