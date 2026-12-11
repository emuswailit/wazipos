from transport.transport_validators import validate_route
import datetime


def it_is_route_peak(route):
    route = validate_route(route.id)
    time_now = datetime.datetime.now().time()
    # time_now = datetime.time(8,1,0)
    # Either peak window counts (the evening one used to be ignored).
    for start, end in ((route.morning_peak_start, route.morning_peak_end), (route.evening_peak_start, route.evening_peak_end)):
        if start and end and start <= time_now <= end:
            return True
    return False
