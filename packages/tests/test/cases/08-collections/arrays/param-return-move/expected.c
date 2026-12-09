#include "runtime.h"

Array_string id_Array_string(Array_string a) {
    return a;
}

int main(void) {
    TSC_INIT();
    String _lit_1[] = {STR_LIT("x"), STR_LIT("y")};
    String *_d_2 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_2, _lit_1, 2 * sizeof(String));
    Array_string _arrlit_3 = {.data = _d_2, .length = 2, .capacity = 2};
    Array_string r = id_Array_string(_arrlit_3);
    tsc_out_string(r.data[1]);
    tsc_out_ch('\n');
    tsc_array_free_string(&r);
    return 0;
}
