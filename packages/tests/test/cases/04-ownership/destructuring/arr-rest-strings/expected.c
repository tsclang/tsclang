#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("Alice"), STR_LIT("Bob"), STR_LIT("Carol")};
    Array_string names = {.data = _lit_0, .length = 3, .capacity = 3};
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
    return 0;
}
