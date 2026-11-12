from rest_framework.exceptions import APIException


class ServiceUnavailable(APIException):
    status_code = 503
    default_detail = '服务暂不可用，请稍后重试。'
    default_code = 'service_unavailable'
