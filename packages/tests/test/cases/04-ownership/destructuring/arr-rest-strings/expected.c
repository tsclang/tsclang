#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("Alice"), STR_LIT("Bob"), STR_LIT("Carol")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_1, _lit_0, 3 * sizeof(String));
    Array_string names = {.data = _d_1, .length = 3, .capacity = 3};
    const String first = names.data[0];
    tsc_string_retain(first);
    Array_string rest = tsc_array_slice_string(names, 1, (int32_t)names.length);
    tsc_out_string(first);
    tsc_out_ch('\n');
    tsc_out_string(rest.data[0]);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)rest.length);
    tsc_out_ch('\n');
    tsc_array_free_string(&rest);
    tsc_string_release(first);
    tsc_array_free_string(&names);
    return 0;
}
