#include "runtime.h"

Array_string takeNames_ref_Array_string(const Array_string *names) {
    return tsc_array_slice_string((*names), 1, (int32_t)(*names).length);
}

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("Alice"), STR_LIT("Bob"), STR_LIT("Carol")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_1, _lit_0, 3 * sizeof(String));
    Array_string src = {.data = _d_1, .length = 3, .capacity = 3};
    Array_string rest = takeNames_ref_Array_string(&src);
    tsc_out_string(rest.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(src.data[0]);
    tsc_out_ch('\n');
    tsc_array_free_string(&rest);
    tsc_array_free_string(&src);
    return 0;
}
